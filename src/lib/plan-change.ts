import type Stripe from 'stripe';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  baseItemOf,
  ensureExtraPropertyPrice,
  extraItemOf,
  extraPropertyQuantity,
  profileHasLiveSubscription,
  type PaidPlan,
} from '@/lib/extra-properties';
import { countBilledProperties } from '@/lib/property-billing';
import {
  extractStripeId,
  getBasePriceId,
  type BillingCycle,
  isLiveSubscriptionStatus,
  syncSubscriptionToProfile,
  type SubscriptionStatus,
} from '@/lib/stripe-sync';

/** Server-side only. Profile reads use the service-role client. */

export interface ChangePlanTarget {
  plan: PaidPlan;
  billing: BillingCycle;
}

export type ChangePlanResult =
  | { ok: true; unchanged: true }
  | { ok: true; unchanged?: false; plan: string; billing: BillingCycle; subscriptionStatus: SubscriptionStatus }
  | { ok: false; status: number; error: string };

export const NO_LIVE_SUBSCRIPTION_MESSAGE =
  "You don't have an active subscription to change. Start one from the billing page.";
export const CARD_REQUIRED_MESSAGE =
  'Add a card before switching to Business; switching ends your free trial.';

async function hasDefaultPaymentMethod(stripe: Stripe, subscription: Stripe.Subscription): Promise<boolean> {
  if (extractStripeId(subscription.default_payment_method as string | { id: string } | null)) return true;
  const customerId = extractStripeId(subscription.customer as string | { id: string } | null);
  if (!customerId) return false;
  const customer = await stripe.customers.retrieve(customerId);
  if ('deleted' in customer && customer.deleted) return false;
  return Boolean(
    extractStripeId(customer.invoice_settings?.default_payment_method as string | { id: string } | null | undefined)
  );
}

/**
 * Move a user's live subscription to another plan and/or billing interval in one Stripe update.
 *
 * The extra-property line is swapped to the new plan's price for the new interval, and its
 * quantity is recalculated from the user's property count and the new plan's included count
 * (dropped when 0, added when needed). Changes are prorated onto the next invoice.
 *
 * The free trial is Pro only: switching to Business while trialing ends the trial, which needs a
 * card on file so the first Business invoice can be paid.
 */
export async function changeSubscriptionPlan(
  stripe: Stripe,
  admin: SupabaseClient,
  userId: string,
  target: ChangePlanTarget
): Promise<ChangePlanResult> {
  const { data: profile } = await admin
    .from('profiles')
    .select('plan, stripe_subscription_id, subscription_status')
    .eq('id', userId)
    .single();

  if (!profileHasLiveSubscription(profile)) {
    return { ok: false, status: 400, error: NO_LIVE_SUBSCRIPTION_MESSAGE };
  }

  const targetBasePriceId = getBasePriceId(target.plan, target.billing);
  if (!targetBasePriceId) {
    return { ok: false, status: 503, error: 'Stripe not configured' };
  }

  const subscription = await stripe.subscriptions.retrieve(profile!.stripe_subscription_id as string);
  if (!isLiveSubscriptionStatus(subscription.status)) {
    return { ok: false, status: 400, error: NO_LIVE_SUBSCRIPTION_MESSAGE };
  }

  const baseItem = baseItemOf(subscription);
  if (!baseItem) {
    return { ok: false, status: 409, error: "We couldn't find the plan on your subscription. Contact support." };
  }
  if (baseItem.price?.id === targetBasePriceId) {
    return { ok: true, unchanged: true };
  }

  const interval = target.billing === 'annual' ? 'year' : 'month';
  const isTrialing = subscription.status === 'trialing';
  const endsTrial = isTrialing && target.plan === 'business';

  if (endsTrial && !(await hasDefaultPaymentMethod(stripe, subscription))) {
    return { ok: false, status: 409, error: CARD_REQUIRED_MESSAGE };
  }

  const propertyCount = await countBilledProperties(admin, userId);
  const extraQuantity = extraPropertyQuantity(target.plan, propertyCount);
  const extraItem = extraItemOf(subscription);

  const items: Stripe.SubscriptionUpdateParams.Item[] = [{ id: baseItem.id, price: targetBasePriceId }];
  if (extraQuantity > 0) {
    const extraPriceId = await ensureExtraPropertyPrice(stripe, target.plan, interval);
    items.push(
      extraItem
        ? { id: extraItem.id, price: extraPriceId, quantity: extraQuantity }
        : { price: extraPriceId, quantity: extraQuantity }
    );
  } else if (extraItem) {
    items.push({ id: extraItem.id, deleted: true });
  }

  const updated = await stripe.subscriptions.update(subscription.id, {
    items,
    proration_behavior: 'create_prorations',
    metadata: { plan: target.plan, billing: target.billing },
    ...(endsTrial ? { trial_end: 'now' as const } : {}),
  });

  const state = await syncSubscriptionToProfile(admin, userId, updated, target.plan);
  return { ok: true, plan: state.plan, billing: target.billing, subscriptionStatus: state.subscriptionStatus };
}
