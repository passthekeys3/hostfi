import { NextRequest, NextResponse } from 'next/server';
import Stripe from 'stripe';
import { stripe } from '@/lib/stripe';
import { createClient } from '@/lib/supabase/server';
import { getServiceClient } from '@/lib/supabase/service';
import { createRateLimiter } from '@/lib/rate-limit';
import { findCustomerAndLiveSubscription } from '@/lib/stripe-sync';

const isRateLimited = createRateLimiter('stripe-cancel', 3, 60_000);

export async function POST(request: NextRequest) {
  try {
    const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
    if (isRateLimited(ip)) {
      return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
    }

    const supabase = await createClient();

    if (!supabase) {
      return NextResponse.json({
        error: 'Service not configured',
      }, { status: 503 });
    }

    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    if (!stripe) {
      return NextResponse.json({ error: 'Stripe not configured' }, { status: 503 });
    }

    const admin = getServiceClient();
    const reader = admin ?? supabase;

    const { data: profile } = await reader
      .from('profiles')
      .select('stripe_subscription_id, stripe_customer_id')
      .eq('id', user.id)
      .single();

    let subscriptionId = profile?.stripe_subscription_id as string | null | undefined;
    if (!subscriptionId) {
      const lookup = await findCustomerAndLiveSubscription(stripe, {
        existingCustomerId: profile?.stripe_customer_id,
        email: user.email,
      });
      subscriptionId = lookup.liveSubscription?.id ?? null;
    }

    if (!subscriptionId) {
      return NextResponse.json({ error: 'No active subscription' }, { status: 400 });
    }

    // Cancel at period end (user keeps access until billing period ends)
    const response = await stripe.subscriptions.update(
      subscriptionId,
      { cancel_at_period_end: true }
    );

    if (admin) {
      await admin
        .from('profiles')
        .update({
          stripe_subscription_id: subscriptionId,
          subscription_status: 'canceled',
          updated_at: new Date().toISOString(),
        })
        .eq('id', user.id);
    }

    return NextResponse.json({
      success: true,
      cancelAt: (response as Stripe.Subscription).cancel_at,
    });
  } catch (error: unknown) {
    console.error('Stripe cancel error:', error);
    const message = error instanceof Error ? error.message : '';

    if (message.includes('API key') || message.includes('placeholder')) {
      return NextResponse.json({
        error: 'Stripe not configured',
      }, { status: 503 });
    }

    return NextResponse.json({ error: 'Failed to cancel subscription' }, { status: 500 });
  }
}
