import type Stripe from 'stripe';
import type { SupabaseClient } from '@supabase/supabase-js';
import { baseItemOf } from '@/lib/extra-properties';
import { PLANS, isStripePriceConfigured, type PlanId } from '@/lib/stripe';

export type SubscriptionStatus = 'active' | 'past_due' | 'canceled' | 'trialing';
export type PaidPlanId = Exclude<PlanId, 'free'>;
export type BillingCycle = 'monthly' | 'annual';

const PLAN_RANK: Record<PlanId, number> = {
  free: 0,
  pro: 1,
  business: 2,
};

const STATUS_PRIORITY: Partial<Record<Stripe.Subscription.Status, number>> = {
  active: 3,
  trialing: 2,
  past_due: 1,
};

export function parsePaidPlanId(value: string | null | undefined): PaidPlanId | null {
  if (value === 'pro' || value === 'business') {
    return value;
  }
  return null;
}

export function getPlanRank(plan: PlanId): number {
  return PLAN_RANK[plan];
}

/**
 * Resolve a HostFi paid plan from a Stripe Price ID.
 * Checks live process.env values first (for testability/runtime updates) and PLANS config.
 */
export function resolvePlanFromPriceId(priceId: string | null | undefined): PaidPlanId | null {
  if (!priceId) return null;

  const proPriceIds = [
    process.env.STRIPE_PRO_MONTHLY_PRICE_ID,
    process.env.STRIPE_PRO_ANNUAL_PRICE_ID,
    isStripePriceConfigured(PLANS.pro.priceId) ? PLANS.pro.priceId : null,
    isStripePriceConfigured(PLANS.pro.annualPriceId) ? PLANS.pro.annualPriceId : null,
  ].filter((id): id is string => Boolean(id));

  if (proPriceIds.includes(priceId)) {
    return 'pro';
  }

  const businessPriceIds = [
    process.env.STRIPE_BUSINESS_MONTHLY_PRICE_ID,
    process.env.STRIPE_BUSINESS_ANNUAL_PRICE_ID,
    isStripePriceConfigured(PLANS.business.priceId) ? PLANS.business.priceId : null,
    isStripePriceConfigured(PLANS.business.annualPriceId) ? PLANS.business.annualPriceId : null,
  ].filter((id): id is string => Boolean(id));

  if (businessPriceIds.includes(priceId)) {
    return 'business';
  }

  return null;
}

/**
 * Resolve the HostFi paid plan from a Stripe Subscription.
 * Price ID takes precedence over metadata so Billing Portal plan changes stay authoritative.
 */
export function resolvePlanFromSubscription(subscription: Stripe.Subscription): PaidPlanId | null {
  // Subscriptions can carry an extra-property line next to the plan line, in any order.
  // Extra-property prices never resolve to a base plan, so the first item that does is the plan.
  for (const item of subscription.items?.data ?? []) {
    const fromPrice = resolvePlanFromPriceId(item.price?.id);
    if (fromPrice) return fromPrice;
  }

  return parsePaidPlanId(subscription.metadata?.plan);
}

/**
 * The configured Stripe price ID for a paid plan and billing cycle, or null when it is
 * missing or still a placeholder default.
 */
export function getBasePriceId(plan: Exclude<PlanId, 'free'>, billing: BillingCycle): string | null {
  const planConfig = PLANS[plan];
  const priceId = billing === 'annual' ? planConfig.annualPriceId : planConfig.priceId;
  return priceId && isStripePriceConfigured(priceId) ? priceId : null;
}

export function isLiveSubscriptionStatus(status: Stripe.Subscription.Status): boolean {
  return status === 'active' || status === 'trialing' || status === 'past_due';
}

export interface ProfileSubscriptionState {
  plan: PlanId;
  subscriptionStatus: SubscriptionStatus;
  stripeSubscriptionId: string | null;
  shouldUpdate: boolean;
}

/**
 * Translate a Stripe Subscription into HostFi profile state.
 * Incomplete/paused subscriptions do NOT grant paid plan access.
 */
export function mapSubscriptionToProfileState(
  subscription: Stripe.Subscription,
  fallbackPlan?: PaidPlanId | null
): ProfileSubscriptionState {
  const resolvedPlan = resolvePlanFromSubscription(subscription) ?? fallbackPlan ?? 'pro';

  switch (subscription.status) {
    case 'active':
      return {
        plan: resolvedPlan,
        subscriptionStatus: subscription.cancel_at_period_end ? 'canceled' : 'active',
        stripeSubscriptionId: subscription.id,
        shouldUpdate: true,
      };
    case 'trialing':
      return {
        plan: resolvedPlan,
        subscriptionStatus: subscription.cancel_at_period_end ? 'canceled' : 'trialing',
        stripeSubscriptionId: subscription.id,
        shouldUpdate: true,
      };
    case 'past_due':
      return {
        plan: resolvedPlan,
        subscriptionStatus: 'past_due',
        stripeSubscriptionId: subscription.id,
        shouldUpdate: true,
      };
    case 'canceled':
    case 'unpaid':
    case 'incomplete_expired':
      return {
        plan: 'free',
        subscriptionStatus: 'canceled',
        stripeSubscriptionId: null,
        shouldUpdate: true,
      };
    default:
      // 'incomplete' | 'paused' — do not prematurely grant or revoke access
      return {
        plan: 'free',
        subscriptionStatus: 'canceled',
        stripeSubscriptionId: null,
        shouldUpdate: false,
      };
  }
}

/**
 * Pick the highest-priority live subscription (active > trialing > past_due,
 * business > pro, newest > oldest).
 */
export function pickBestActiveSubscription(
  subscriptions: Stripe.Subscription[],
  excludeSubscriptionId?: string
): Stripe.Subscription | null {
  const live = subscriptions.filter(
    (sub) => sub.id !== excludeSubscriptionId && isLiveSubscriptionStatus(sub.status)
  );
  if (live.length === 0) return null;

  live.sort((a, b) => {
    const statusDiff = (STATUS_PRIORITY[b.status] ?? 0) - (STATUS_PRIORITY[a.status] ?? 0);
    if (statusDiff !== 0) return statusDiff;

    const planA = resolvePlanFromSubscription(a) ?? 'pro';
    const planB = resolvePlanFromSubscription(b) ?? 'pro';
    const planDiff = PLAN_RANK[planB] - PLAN_RANK[planA];
    if (planDiff !== 0) return planDiff;

    return (b.created ?? 0) - (a.created ?? 0);
  });

  return live[0];
}

export function extractStripeId(
  value: string | { id: string } | null | undefined
): string | null {
  if (!value) return null;
  return typeof value === 'string' ? value : value.id || null;
}

export interface ProfileLookupIdentity {
  userId?: string | null;
  subscriptionId?: string | null;
  customerId?: string | null;
  email?: string | null;
}

export interface ProfileUpdateResult {
  updated: boolean;
  userId: string | null;
  error: unknown;
}

/**
 * Update a HostFi profile using a service-role Supabase client, resolving the
 * profile in priority order: userId -> stripe_subscription_id -> stripe_customer_id -> exact case-insensitive email.
 */
export async function updateProfileByIdentity(
  supabase: SupabaseClient,
  identity: ProfileLookupIdentity,
  patch: Record<string, unknown>
): Promise<ProfileUpdateResult> {
  const payload = {
    ...patch,
    updated_at: new Date().toISOString(),
  };

  if (identity.userId) {
    const { data, error } = await supabase
      .from('profiles')
      .update(payload)
      .eq('id', identity.userId)
      .select('id');

    if (error) return { updated: false, userId: null, error };
    if (data && data.length > 0) {
      return { updated: true, userId: data[0].id as string, error: null };
    }
  }

  if (identity.subscriptionId) {
    const { data, error } = await supabase
      .from('profiles')
      .update(payload)
      .eq('stripe_subscription_id', identity.subscriptionId)
      .select('id');

    if (error) return { updated: false, userId: null, error };
    if (data && data.length > 0) {
      return { updated: true, userId: data[0].id as string, error: null };
    }
  }

  if (identity.customerId) {
    const { data, error } = await supabase
      .from('profiles')
      .update(payload)
      .eq('stripe_customer_id', identity.customerId)
      .select('id');

    if (error) return { updated: false, userId: null, error };
    if (data && data.length > 0) {
      return { updated: true, userId: data[0].id as string, error: null };
    }
  }

  const normalizedEmail = identity.email?.trim().toLowerCase();
  if (normalizedEmail) {
    // Query candidates by ilike, then verify exact lowercase equality so SQL wildcards (_ or %) cannot overmatch
    const { data: candidates, error: selectError } = await supabase
      .from('profiles')
      .select('id, email')
      .ilike('email', normalizedEmail)
      .limit(10);

    if (selectError) return { updated: false, userId: null, error: selectError };

    const exactMatch = candidates?.find(
      (row) => typeof row.email === 'string' && row.email.trim().toLowerCase() === normalizedEmail
    );

    if (exactMatch?.id) {
      const { data, error } = await supabase
        .from('profiles')
        .update(payload)
        .eq('id', exactMatch.id)
        .select('id');

      if (error) return { updated: false, userId: null, error };
      if (data && data.length > 0) {
        return { updated: true, userId: data[0].id as string, error: null };
      }
    }
  }

  return { updated: false, userId: null, error: null };
}

export interface StripeCustomerLookupResult {
  customerId: string | null;
  liveSubscription: Stripe.Subscription | null;
  liveSubscriptionCount: number;
}

/**
 * Inspect Stripe across both the user's saved customer ID and any Stripe customers
 * matching their email to prevent duplicate subscriptions and self-heal missed webhooks.
 */
export async function findCustomerAndLiveSubscription(
  stripeClient: Stripe,
  params: {
    existingCustomerId?: string | null;
    email?: string | null;
  }
): Promise<StripeCustomerLookupResult> {
  const candidateCustomerIds: string[] = [];

  if (params.existingCustomerId) {
    try {
      const existing = await stripeClient.customers.retrieve(params.existingCustomerId);
      if (!('deleted' in existing && existing.deleted)) {
        candidateCustomerIds.push(existing.id);
      }
    } catch {
      // Saved customer ID no longer exists in Stripe (e.g. test/live switch) — fall back to email lookup
    }
  }

  const trimmedEmail = params.email?.trim();
  if (trimmedEmail) {
    const emailsToQuery = [trimmedEmail];
    const lowerEmail = trimmedEmail.toLowerCase();
    if (lowerEmail !== trimmedEmail) {
      emailsToQuery.push(lowerEmail);
    }
    for (const emailQuery of emailsToQuery) {
      const listed = await stripeClient.customers.list({
        email: emailQuery,
        limit: 10,
      });
      for (const customer of listed.data) {
        if (!('deleted' in customer && customer.deleted) && !candidateCustomerIds.includes(customer.id)) {
          candidateCustomerIds.push(customer.id);
        }
      }
    }
  }

  const allLiveSubscriptions: Stripe.Subscription[] = [];
  for (const customerId of candidateCustomerIds) {
    const subs = await stripeClient.subscriptions.list({
      customer: customerId,
      status: 'all',
      limit: 20,
    });
    for (const sub of subs.data) {
      if (isLiveSubscriptionStatus(sub.status)) {
        allLiveSubscriptions.push(sub);
      }
    }
  }

  const liveSubscription = pickBestActiveSubscription(allLiveSubscriptions);
  const resolvedCustomerId = liveSubscription
    ? extractStripeId(liveSubscription.customer) ?? candidateCustomerIds[0] ?? null
    : candidateCustomerIds[0] ?? null;

  return {
    customerId: resolvedCustomerId,
    liveSubscription,
    liveSubscriptionCount: allLiveSubscriptions.length,
  };
}

/**
 * Sync a live Stripe subscription onto a user's profile row using a service-role client.
 */
export async function syncSubscriptionToProfile(
  supabase: SupabaseClient,
  userId: string,
  subscription: Stripe.Subscription,
  fallbackPlan?: PaidPlanId | null
): Promise<ProfileSubscriptionState> {
  const state = mapSubscriptionToProfileState(subscription, fallbackPlan);
  const customerId = extractStripeId(subscription.customer);

  if (!state.shouldUpdate) {
    return state;
  }

  const patch: Record<string, unknown> = {
    plan: state.plan,
    subscription_status: state.subscriptionStatus,
    stripe_subscription_id: state.stripeSubscriptionId,
  };

  if (customerId) {
    patch.stripe_customer_id = customerId;
  }

  const { error } = await supabase
    .from('profiles')
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq('id', userId);

  if (error) {
    throw error;
  }

  return state;
}

export interface SubscriptionDisplayInfo {
  /** Unix seconds when the trial ends, only while the subscription is trialing. */
  trialEnd: number | null;
  billingInterval: 'month' | 'year' | null;
}

/** Billing details the billing page needs that are not stored on the profile. */
export function getSubscriptionDisplayInfo(subscription: Stripe.Subscription): SubscriptionDisplayInfo {
  const interval = baseItemOf(subscription)?.price?.recurring?.interval;
  return {
    trialEnd: subscription.status === 'trialing' ? subscription.trial_end ?? null : null,
    billingInterval: interval === 'month' || interval === 'year' ? interval : null,
  };
}
