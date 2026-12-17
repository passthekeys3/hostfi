import { NextRequest, NextResponse } from 'next/server';
import { authenticateRequest } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import { sendEmail } from '@/lib/email';
import { monthlyPnLEmail } from '@/lib/email-templates';
import { createAsyncRateLimiter } from '@/lib/rate-limit';
import {
  canUseReports,
  loadMonthlyPnL,
  monthlyPnLCsv,
  monthlyPnLCsvFilename,
  parseReportMonth,
} from '@/lib/report-email';

// 5 emails per hour per signed-in user.
const isRateLimited = createAsyncRateLimiter('report-email', 5, 60 * 60_000);

/**
 * POST /api/email/report
 * Emails the signed-in user their monthly profit and loss for the month the Reports page is showing.
 * Body: { type?: 'monthly', month: 'YYYY-MM' }
 *
 * The numbers are recomputed here from the database; nothing but the month key comes from the client.
 * The only recipient is the signed-in user's own account email.
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await authenticateRequest();
    const supabase = await createClient();
    if (!supabase) return NextResponse.json({ error: 'Database not configured' }, { status: 503 });

    let body: { type?: unknown; month?: unknown };
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
    }
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
    }
    if (body.type !== undefined && body.type !== 'monthly') {
      return NextResponse.json({ error: 'Unsupported report type' }, { status: 400 });
    }
    const period = parseReportMonth(body.month);
    if (!period) {
      return NextResponse.json({ error: 'month must be YYYY-MM' }, { status: 400 });
    }

    const { data: profile } = await supabase
      .from('profiles')
      .select('plan, full_name, email')
      .eq('id', auth.userId)
      .single();
    if (!canUseReports(profile?.plan)) {
      return NextResponse.json({ error: 'Reports require a Pro plan.' }, { status: 403 });
    }

    const recipient = auth.email || profile?.email;
    if (!recipient) {
      return NextResponse.json({ error: 'No email on file' }, { status: 400 });
    }

    if (await isRateLimited(auth.userId)) {
      return NextResponse.json({ error: 'You can email up to 5 reports per hour. Try again later.' }, { status: 429 });
    }

    const pnl = await loadMonthlyPnL(supabase, auth.userId, period.year, period.month);
    const template = monthlyPnLEmail(profile?.full_name || '', pnl, { csvAttached: true });
    const sent = await sendEmail({
      to: recipient,
      subject: template.subject,
      html: template.htmlBody,
      tag: 'monthly-pnl-manual',
      attachments: [{ name: monthlyPnLCsvFilename(pnl), content: monthlyPnLCsv(pnl), contentType: 'text/csv' }],
    });
    if (!sent) {
      return NextResponse.json({ error: 'Could not send the email. Please try again.' }, { status: 502 });
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof NextResponse) return error;
    console.error('Report email error:', error);
    return NextResponse.json({ error: 'Failed to send report' }, { status: 500 });
  }
}
