import { NextRequest, NextResponse } from 'next/server';
import { timingSafeEqual } from 'crypto';
import { sendOnboardingEmail, type OnboardingEmailType } from '@/lib/onboarding-email';
import { createRateLimiter } from '@/lib/rate-limit';
import { onboardingAuthDecision } from '@/lib/signup-flow';

const isRateLimited = createRateLimiter('onboarding-email', 5, 60_000);

function isInternalSecret(authHeader: string | null, secret: string | undefined): boolean {
  if (!secret || !authHeader) return false;
  const expected = Buffer.from(`Bearer ${secret}`);
  const actual = Buffer.from(authHeader);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

async function callerFromRequest(
  authHeader: string | null,
  internalSecret: string | undefined,
  supabaseUrl: string | undefined,
  anonKey: string | undefined,
): Promise<string | null> {
  const bearer = authHeader?.startsWith('Bearer ') ? authHeader.slice('Bearer '.length) : null;
  if (bearer && bearer !== internalSecret && supabaseUrl && anonKey) {
    const { createClient } = await import('@supabase/supabase-js');
    const verifier = createClient(supabaseUrl, anonKey);
    const { data: { user } } = await verifier.auth.getUser(bearer);
    if (user) return user.id;
  }
  const { createClient: createServerClient } = await import('@/lib/supabase/server');
  const userSupabase = await createServerClient();
  if (!userSupabase) return null;
  const { data: { user } } = await userSupabase.auth.getUser();
  return user?.id ?? null;
}

/**
 * POST /api/email/onboarding
 * Triggers onboarding emails. Called internally after signup or via cron.
 * 
 * Body: { type: 'welcome' | 'tips' | 'check-in', userId: string }
 */
export async function POST(request: NextRequest) {
  const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
  if (isRateLimited(ip)) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
  }

  try {
    const internalSecret = process.env.INTERNAL_API_SECRET;
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    const authHeader = request.headers.get('authorization');
    const isServiceCall = isInternalSecret(authHeader, internalSecret);

    const { type, userId } = await request.json();
    if (!type || !userId) {
      return NextResponse.json({ error: 'Missing type or userId' }, { status: 400 });
    }

    const callerUserId = isServiceCall ? null : await callerFromRequest(authHeader, internalSecret, supabaseUrl, anonKey);
    const decision = onboardingAuthDecision({
      isProduction: process.env.NODE_ENV === 'production',
      isService: isServiceCall,
      type,
      requestedUserId: userId,
      callerUserId,
    });
    if (!decision.ok) {
      return NextResponse.json({ error: decision.error }, { status: decision.status });
    }

    if (!['welcome', 'tips', 'check-in'].includes(type)) {
      return NextResponse.json({ error: 'Invalid email type' }, { status: 400 });
    }

    const result = await sendOnboardingEmail(type as OnboardingEmailType, userId);
    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }

    return NextResponse.json({ success: true, messageId: result.messageId });
  } catch (error) {
    console.error('Onboarding email error:', error);
    return NextResponse.json({ error: 'Failed to send email' }, { status: 500 });
  }
}
