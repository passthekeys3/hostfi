import { NextRequest, NextResponse } from 'next/server';
import { stripe } from '@/lib/stripe';
import { authenticateRequest } from '@/lib/auth';
import { getServiceClient } from '@/lib/supabase/service';
import { createAsyncRateLimiter } from '@/lib/rate-limit';
import { findCustomerAndLiveSubscription } from '@/lib/stripe-sync';

const isRateLimited = createAsyncRateLimiter('stripe-portal', 5, 60_000);

export async function POST(request: NextRequest) {
  try {
    const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
    if (await isRateLimited(ip)) {
      return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
    }

    const auth = await authenticateRequest();

    if (!stripe) {
      return NextResponse.json({ error: 'Stripe not configured' }, { status: 503 });
    }

    const admin = getServiceClient();
    if (!admin) {
      return NextResponse.json({ error: 'Database not configured' }, { status: 500 });
    }

    const { data: profile } = await admin
      .from('profiles')
      .select('stripe_customer_id')
      .eq('id', auth.userId)
      .single();

    const lookup = await findCustomerAndLiveSubscription(stripe, {
      existingCustomerId: profile?.stripe_customer_id,
      email: auth.email,
    });

    const customerId = lookup.customerId;
    if (!customerId) {
      return NextResponse.json(
        { error: 'No Stripe billing account found yet. Upgrade to a paid plan first.' },
        { status: 400 }
      );
    }

    if (profile?.stripe_customer_id !== customerId) {
      await admin
        .from('profiles')
        .update({
          stripe_customer_id: customerId,
          updated_at: new Date().toISOString(),
        })
        .eq('id', auth.userId);
    }

    const origin = request.nextUrl.origin;
    const portalSession = await stripe.billingPortal.sessions.create({
      customer: customerId,
      return_url: `${origin}/dashboard/billing`,
    });

    return NextResponse.json({ url: portalSession.url });
  } catch (error: unknown) {
    if (error instanceof NextResponse) return error;
    console.error('Stripe portal error:', error);
    const message = error instanceof Error ? error.message : '';

    if (message.includes('No configuration provided') || message.includes('portal')) {
      return NextResponse.json(
        {
          error:
            'The Stripe billing portal is not enabled yet. Please contact support@hostfi.ai for invoice or payment method changes.',
        },
        { status: 503 }
      );
    }

    return NextResponse.json({ error: 'Failed to open billing portal' }, { status: 500 });
  }
}
