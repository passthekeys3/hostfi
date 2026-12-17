import { NextRequest, NextResponse } from 'next/server';
import { createRateLimiter } from '@/lib/rate-limit';
import { sendEmail } from '@/lib/email';
import { escapeHtml } from '@/lib/escape-html';
import { verifyUnsubscribeToken, unsubscribePageUrl } from '@/lib/unsubscribe-token';

const isRateLimited = createRateLimiter('unsubscribe', 10, 60_000);

const OFF_PREFS = {
  email_weekly_digest: false,
  email_monthly_report: false,
  email_monthly_pnl: false,
  email_tips: false,
  email_anomaly_alerts: false,
};

/**
 * POST /api/email/unsubscribe
 * - ?u=<id>&t=<token> (RFC 8058 one-click) or JSON { userId, token }: unsubscribes that user.
 * - JSON { email }: sends a confirmation link to that address if it has an account (preferences are NOT changed).
 * The email form always returns success to avoid leaking email existence.
 */
export async function POST(request: NextRequest) {
  const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
  if (isRateLimited(ip)) {
    return NextResponse.json({ success: true }); // Don't reveal rate limiting
  }

  try {
    const qUserId = request.nextUrl.searchParams.get('u');
    const qToken = request.nextUrl.searchParams.get('t');

    let userId: string | null = null;
    let token: string | null = null;
    let email: string | null = null;

    if (qUserId && qToken) {
      // One-click: body is form-encoded, don't parse it
      userId = qUserId;
      token = qToken;
    } else {
      const body = await request.json().catch(() => ({}));
      if (typeof body?.userId === 'string' && typeof body?.token === 'string') {
        userId = body.userId;
        token = body.token;
      } else if (typeof body?.email === 'string') {
        email = body.email;
      }
    }

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

    if (userId && token) {
      if (!verifyUnsubscribeToken(userId, token)) {
        return NextResponse.json({ error: 'Invalid or expired link' }, { status: 400 });
      }
      if (!supabaseUrl || !serviceKey) {
        return NextResponse.json({ success: true });
      }
      const { createClient } = await import('@supabase/supabase-js');
      const supabase = createClient(supabaseUrl, serviceKey);
      await supabase
        .from('profiles')
        .update({ email_preferences: OFF_PREFS })
        .eq('id', userId);
      return NextResponse.json({ success: true });
    }

    if (!email) {
      return NextResponse.json({ success: true });
    }

    if (!supabaseUrl || !serviceKey) {
      return NextResponse.json({ success: true });
    }

    const { createClient } = await import('@supabase/supabase-js');
    const supabase = createClient(supabaseUrl, serviceKey);

    const { data: profile } = await supabase
      .from('profiles')
      .select('id, email')
      .eq('email', email.toLowerCase())
      .single();

    if (profile?.email) {
      let link: string | null = null;
      try {
        link = unsubscribePageUrl(profile.id);
      } catch (err) {
        console.error('Could not sign unsubscribe link:', err);
      }
      if (link) {
        await sendEmail({
          to: profile.email,
          subject: 'Confirm unsubscribe from HostFi emails',
          tag: 'unsubscribe-confirm',
          html: `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; max-width: 520px; margin: 0 auto; padding: 40px 20px;">
        <h1 style="font-size: 20px; font-weight: 700; color: #111827; margin-bottom: 16px;">Confirm unsubscribe</h1>
        <p style="font-size: 15px; color: #6B7280; line-height: 1.6; margin-bottom: 24px;">
          We received a request to unsubscribe ${escapeHtml(profile.email)} from HostFi marketing emails. Click the button below to confirm. If you didn't ask for this, you can ignore this email.
        </p>
        <a href="${escapeHtml(link)}" style="display: inline-block; background: #111827; color: white; font-size: 14px; font-weight: 600; padding: 12px 24px; border-radius: 8px; text-decoration: none;">
          Confirm unsubscribe
        </a>
      </div>`,
        });
      }
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Unsubscribe request failed:', error);
    return NextResponse.json({ success: true }); // Never reveal errors
  }
}
