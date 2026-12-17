import { NextRequest, NextResponse } from 'next/server';
import Stripe from 'stripe';
import { stripe, PLANS, type PlanId } from '@/lib/stripe';
import {
  TRIAL_DAYS,
  ensureExtraPropertyPrice,
  extraPropertyQuantity,
} from '@/lib/extra-properties';
import { createClient } from '@/lib/supabase/server';
import { getServiceClient } from '@/lib/supabase/service';
import { countBilledProperties } from '@/lib/property-billing';
import { createAsyncRateLimiter } from '@/lib/rate-limit';
import {
  findCustomerAndLiveSubscription,
  getBasePriceId,
  getPlanRank,
  syncSubscriptionToProfile,
} from '@/lib/stripe-sync';

const isRateLimited = createAsyncRateLimiter('stripe-checkout', 5, 60_000);

export async function POST(request: NextRequest) {
  try {
    const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
    if (await isRateLimited(ip)) {
      return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
    }

    const body = (await request.json()) as {
      plan?: PlanId;
      billing?: 'monthly' | 'annual';
      trial?: boolean;
    };
    const plan = body.plan;
    const wantsTrial = body.trial === true;
    const billing = body.billing === 'annual' ? 'annual' : 'monthly';

    if (!plan || !PLANS[plan]) {
      return NextResponse.json({ error: 'Invalid plan' }, { status: 400 });
    }

    if (plan === 'free') {
      return NextResponse.json({ error: 'Free plan does not require checkout' }, { status: 400 });
    }

    if (wantsTrial && plan !== 'pro') {
      return NextResponse.json({ error: 'The free trial is only available on the Pro plan.' }, { status: 400 });
    }

    const priceId = getBasePriceId(plan, billing);
    if (!priceId) {
      return NextResponse.json({ error: 'Stripe not configured' }, { status: 503 });
    }

    if (!stripe) {
      return NextResponse.json({ error: 'Stripe not configured' }, { status: 503 });
    }

    // Require an authenticated HostFi user so every subscription is guaranteed to link to an account
    const supabase = await createClient();
    if (!supabase) {
      return NextResponse.json({ error: 'Database not configured' }, { status: 503 });
    }

    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      return NextResponse.json({ error: 'Please sign in to upgrade your plan.' }, { status: 401 });
    }

    const admin = getServiceClient();
    if (!admin) {
      return NextResponse.json({ error: 'Database not configured' }, { status: 500 });
    }

    const { data: profile } = await admin
      .from('profiles')
      .select('plan, stripe_customer_id, stripe_subscription_id, subscription_status')
      .eq('id', user.id)
      .single();

    const origin = request.nextUrl.origin;

    // Check Stripe across both saved customer ID and email before starting a new checkout
    // so users who already paid (even if a webhook was delayed or missed) are NEVER double-charged.
    const lookup = await findCustomerAndLiveSubscription(stripe, {
      existingCustomerId: profile?.stripe_customer_id,
      email: user.email,
    });

    if (wantsTrial && lookup.liveSubscription) {
      return NextResponse.json(
        { error: 'You already have a subscription, so the free trial is not available.' },
        { status: 409 }
      );
    }

    if (lookup.liveSubscription) {
      const syncedState = await syncSubscriptionToProfile(admin, user.id, lookup.liveSubscription);

      if (getPlanRank(syncedState.plan) >= getPlanRank(plan)) {
        return NextResponse.json({
          alreadySubscribed: true,
          plan: syncedState.plan,
          subscriptionStatus: syncedState.subscriptionStatus,
          message: `Your ${PLANS[syncedState.plan].name} plan is already active — we've synced your account.`,
        });
      }

      // Already on an active lower paid tier (e.g. Pro -> Business): the client switches plans in the
      // app (POST /api/stripe/change-plan) instead of creating a second concurrent subscription.
      // A subscription that is set to cancel at period end is not "live" for the profile, so
      // change-plan would refuse it; send those to the Billing Portal, where it can be resumed.
      if (!lookup.liveSubscription.cancel_at_period_end) {
        return NextResponse.json(
          {
            changePlan: true,
            plan,
            billing,
            error: 'You already have a subscription. Switch plans from the billing page.',
          },
          { status: 409 }
        );
      }

      if (lookup.customerId) {
        try {
          const portalSession = await stripe.billingPortal.sessions.create({
            customer: lookup.customerId,
            return_url: `${origin}/dashboard/billing`,
          });
          return NextResponse.json({ url: portalSession.url, isPortal: true });
        } catch (portalErr) {
          console.error('Billing portal unavailable for plan switch:', portalErr);
        }
      }

      return NextResponse.json(
        {
          error:
            'You already have an active paid subscription. Please switch plans from the Billing Portal or contact support@hostfi.ai so you are not billed twice.',
          plan: syncedState.plan,
          subscriptionStatus: syncedState.subscriptionStatus,
        },
        { status: 409 }
      );
    }

    // Reuse or create a single Stripe Customer and persist its ID BEFORE Checkout
    // so retries can never create duplicate Stripe Customers.
    let customerId = lookup.customerId;
    if (!customerId) {
      const createdCustomer = await stripe.customers.create({
        email: user.email,
        metadata: { userId: user.id },
      });
      customerId = createdCustomer.id;
    }

    // The trial is one per customer: refuse if this Stripe customer has ever had a subscription.
    if (wantsTrial && lookup.customerId) {
      const history = await stripe.subscriptions.list({ customer: lookup.customerId, status: 'all', limit: 1 });
      if (history.data.length > 0) {
        return NextResponse.json(
          { error: 'The free trial is only available once, and your account has already had a subscription.' },
          { status: 409 }
        );
      }
    }

    if (profile?.stripe_customer_id !== customerId) {
      await admin
        .from('profiles')
        .update({
          stripe_customer_id: customerId,
          updated_at: new Date().toISOString(),
        })
        .eq('id', user.id);
    }

    // Reuse an existing open checkout session for the same plan/billing (and expire stale/different ones)
    // so rapid double-clicks or multiple tabs cannot produce two paid subscriptions.
    const nowSeconds = Math.floor(Date.now() / 1000);
    const openSessions = await stripe.checkout.sessions.list({
      customer: customerId,
      status: 'open',
      limit: 10,
    });

    let reusableUrl: string | null = null;
    for (const openSession of openSessions.data) {
      const matchesRequested =
        openSession.mode === 'subscription' &&
        openSession.metadata?.plan === plan &&
        openSession.metadata?.billing === billing &&
        (openSession.metadata?.trial === 'true') === wantsTrial &&
        openSession.expires_at > nowSeconds + 300 &&
        Boolean(openSession.url);

      if (matchesRequested && !reusableUrl) {
        reusableUrl = openSession.url;
      } else {
        try {
          await stripe.checkout.sessions.expire(openSession.id);
        } catch {
          // Session may have just expired or completed — ignore
        }
      }
    }

    if (reusableUrl) {
      return NextResponse.json({ url: reusableUrl });
    }

    // Accounts that already have more than the included properties pay for the extras from day one
    // (they cost $0 while a trial runs).
    // Inactive properties are not billed.
    const propertyCount = await countBilledProperties(admin, user.id);
    const extraQuantity = extraPropertyQuantity(plan, propertyCount);

    const lineItems: Stripe.Checkout.SessionCreateParams.LineItem[] = [{ price: priceId, quantity: 1 }];
    if (extraQuantity > 0 && (plan === 'pro' || plan === 'business')) {
      const extraPriceId = await ensureExtraPropertyPrice(
        stripe,
        plan,
        billing === 'annual' ? 'year' : 'month'
      );
      lineItems.push({ price: extraPriceId, quantity: extraQuantity });
    }

    const metadata: Record<string, string> = { plan, billing, userId: user.id };
    if (wantsTrial) metadata.trial = 'true';

    const sessionConfig: Stripe.Checkout.SessionCreateParams = {
      mode: 'subscription',
      customer: customerId,
      client_reference_id: user.id,
      line_items: lineItems,
      success_url: `${origin}/dashboard/billing?upgrade=success&plan=${plan}&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${origin}/dashboard/billing?upgrade=cancelled`,
      subscription_data: {
        metadata,
        ...(wantsTrial
          ? {
              trial_period_days: TRIAL_DAYS,
              trial_settings: { end_behavior: { missing_payment_method: 'cancel' } },
            }
          : {}),
      },
      metadata,
      allow_promotion_codes: true,
      ...(wantsTrial ? { payment_method_collection: 'if_required' } : {}),
    };

    const session = await stripe.checkout.sessions.create(sessionConfig);

    return NextResponse.json({ url: session.url });
  } catch (error: unknown) {
    console.error('Stripe checkout error:', error);
    const message = error instanceof Error ? error.message : '';

    if (message.includes('API key') || message.includes('placeholder')) {
      return NextResponse.json({ error: 'Stripe not configured' }, { status: 503 });
    }

    return NextResponse.json({ error: 'Failed to create checkout session' }, { status: 500 });
  }
}
