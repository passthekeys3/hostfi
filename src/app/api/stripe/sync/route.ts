import { NextRequest, NextResponse } from 'next/server';
import type Stripe from 'stripe';
import { stripe, type PlanId } from '@/lib/stripe';
import { authenticateRequest } from '@/lib/auth';
import { getServiceClient } from '@/lib/supabase/service';
import { createAsyncRateLimiter } from '@/lib/rate-limit';
import {
  extractStripeId,
  findCustomerAndLiveSubscription,
  getSubscriptionDisplayInfo,
  mapSubscriptionToProfileState,
  parsePaidPlanId,
  syncSubscriptionToProfile,
  type SubscriptionStatus,
} from '@/lib/stripe-sync';

const isRateLimited = createAsyncRateLimiter('stripe-sync', 10, 60_000);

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

    let sessionId: string | undefined;
    try {
      const body = (await request.json()) as { sessionId?: string };
      if (typeof body?.sessionId === 'string' && body.sessionId.startsWith('cs_')) {
        sessionId = body.sessionId;
      }
    } catch {
      // Empty body is valid for manual/automatic reconciliation
    }

    const { data: profile } = await admin
      .from('profiles')
      .select('plan, stripe_customer_id, stripe_subscription_id, subscription_status')
      .eq('id', auth.userId)
      .single();

    // Path A: Verify a specific Checkout Session returned from Stripe redirect
    if (sessionId) {
      const session = await stripe.checkout.sessions.retrieve(sessionId, {
        expand: ['subscription'],
      });

      const metaUserId = session.metadata?.userId || session.client_reference_id || null;
      const sessionCustomerId = extractStripeId(session.customer);
      const sessionEmail = (
        session.customer_email ||
        session.customer_details?.email ||
        ''
      )
        .trim()
        .toLowerCase();

      const ownsSession =
        metaUserId === auth.userId ||
        (!metaUserId &&
          Boolean(profile?.stripe_customer_id) &&
          sessionCustomerId === profile?.stripe_customer_id) ||
        (!metaUserId &&
          Boolean(auth.email) &&
          Boolean(sessionEmail) &&
          sessionEmail === auth.email!.trim().toLowerCase());

      if (!ownsSession) {
        return NextResponse.json({ error: 'Checkout session does not belong to this account' }, { status: 403 });
      }

      const isPaid =
        session.status === 'complete' &&
        (session.payment_status === 'paid' || session.payment_status === 'no_payment_required');

      if (isPaid) {
        const fallbackPlan = parsePaidPlanId(session.metadata?.plan) ?? 'pro';
        const expandedSub =
          session.subscription && typeof session.subscription !== 'string'
            ? (session.subscription as Stripe.Subscription)
            : null;
        const subId = extractStripeId(session.subscription);

        const subscription =
          expandedSub ?? (subId ? await stripe.subscriptions.retrieve(subId) : null);

        if (subscription) {
          const state = await syncSubscriptionToProfile(admin, auth.userId, subscription, fallbackPlan);
          if (state.shouldUpdate) {
            return NextResponse.json({
              synced: true,
              plan: state.plan,
              subscriptionStatus: state.subscriptionStatus,
              ...getSubscriptionDisplayInfo(subscription),
            });
          }
        } else if (sessionCustomerId) {
          const { error } = await admin
            .from('profiles')
            .update({
              plan: fallbackPlan,
              stripe_customer_id: sessionCustomerId,
              subscription_status: 'active',
              updated_at: new Date().toISOString(),
            })
            .eq('id', auth.userId);

          if (error) {
            throw error;
          }

          return NextResponse.json({
            synced: true,
            plan: fallbackPlan,
            subscriptionStatus: 'active' as SubscriptionStatus,
          });
        }
      }

      return NextResponse.json({
        synced: false,
        pending: session.status !== 'expired',
        plan: (profile?.plan as PlanId) || 'free',
        subscriptionStatus: (profile?.subscription_status as SubscriptionStatus | null) || null,
      });
    }

    // Path B: Reconcile from Stripe across saved customer ID and email
    const lookup = await findCustomerAndLiveSubscription(stripe, {
      existingCustomerId: profile?.stripe_customer_id,
      email: auth.email,
    });

    if (lookup.liveSubscription) {
      const state = await syncSubscriptionToProfile(admin, auth.userId, lookup.liveSubscription);
      return NextResponse.json({
        synced: true,
        plan: state.plan,
        subscriptionStatus: state.subscriptionStatus,
        duplicateSubscriptionsFound: lookup.liveSubscriptionCount > 1,
        ...getSubscriptionDisplayInfo(lookup.liveSubscription),
      });
    }

    // If profile still claims a paid subscription ID that is no longer live in Stripe, reconcile it
    if (profile?.stripe_subscription_id) {
      try {
        const sub = await stripe.subscriptions.retrieve(profile.stripe_subscription_id);
        const state = mapSubscriptionToProfileState(sub);
        if (state.shouldUpdate) {
          await syncSubscriptionToProfile(admin, auth.userId, sub);
          return NextResponse.json({
            synced: true,
            plan: state.plan,
            subscriptionStatus: state.subscriptionStatus,
            ...getSubscriptionDisplayInfo(sub),
          });
        }
      } catch {
        // Subscription ID not found in current Stripe mode — leave profile untouched
      }
    }

    return NextResponse.json({
      synced: false,
      plan: (profile?.plan as PlanId) || 'free',
      subscriptionStatus: (profile?.subscription_status as SubscriptionStatus | null) || null,
    });
  } catch (error: unknown) {
    if (error instanceof NextResponse) return error;
    console.error('Stripe sync error:', error);
    return NextResponse.json({ error: 'Failed to sync billing status' }, { status: 500 });
  }
}
