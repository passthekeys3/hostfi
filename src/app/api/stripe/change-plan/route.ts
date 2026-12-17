import { NextRequest, NextResponse } from 'next/server';
import { stripe } from '@/lib/stripe';
import { authenticateRequest } from '@/lib/auth';
import { getServiceClient } from '@/lib/supabase/service';
import { createAsyncRateLimiter } from '@/lib/rate-limit';
import { changeSubscriptionPlan } from '@/lib/plan-change';

const isRateLimited = createAsyncRateLimiter('stripe-change-plan', 5, 60_000);

/**
 * POST /api/stripe/change-plan { plan: 'pro' | 'business', billing: 'monthly' | 'annual' }
 * Switch a live subscription to another plan or billing interval, prorated.
 */
export async function POST(request: NextRequest) {
  try {
    const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
    if (await isRateLimited(ip)) {
      return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
    }

    const auth = await authenticateRequest();

    const body = (await request.json().catch(() => ({}))) as { plan?: unknown; billing?: unknown };
    if (body.plan !== 'pro' && body.plan !== 'business') {
      return NextResponse.json({ error: 'Invalid plan' }, { status: 400 });
    }
    if (body.billing !== 'monthly' && body.billing !== 'annual') {
      return NextResponse.json({ error: 'Invalid billing interval' }, { status: 400 });
    }

    if (!stripe) {
      return NextResponse.json({ error: 'Stripe not configured' }, { status: 503 });
    }

    const admin = getServiceClient();
    if (!admin) {
      return NextResponse.json({ error: 'Database not configured' }, { status: 500 });
    }

    const result = await changeSubscriptionPlan(stripe, admin, auth.userId, {
      plan: body.plan,
      billing: body.billing,
    });

    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }
    if (result.unchanged) {
      return NextResponse.json({ unchanged: true });
    }
    return NextResponse.json({
      plan: result.plan,
      billing: result.billing,
      subscriptionStatus: result.subscriptionStatus,
    });
  } catch (error: unknown) {
    if (error instanceof NextResponse) return error;
    console.error('Stripe change-plan error:', error);
    return NextResponse.json({ error: 'Failed to change plan' }, { status: 500 });
  }
}
