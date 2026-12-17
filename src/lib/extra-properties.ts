import type Stripe from 'stripe';
import { PROPERTY_LIMITS, type Plan } from '@/lib/feature-gates';

/**
 * Extra-property billing.
 *
 * Paid plans include a number of properties. Anything above that is billed as a
 * second line item on the same Stripe subscription (quantity = properties - included).
 * Stripe bills every line of a subscription on the same cycle, so yearly subscribers
 * get a yearly per-property price (20% off the monthly rate x 12).
 *
 * This module has no runtime Stripe import, so the pure helpers are safe to use from
 * client components.
 */

export type PaidPlan = Exclude<Plan, 'free'>;
export type ExtraPropertyInterval = 'month' | 'year';

/** Sanity ceiling for properties on a paid, billable account. */
export const MAX_PROPERTIES_CEILING = 250;

export const TRIAL_DAYS = 14;

export const EXTRA_PROPERTY_PRICE_CENTS: Record<PaidPlan, Record<ExtraPropertyInterval, number>> = {
  pro: { month: 250, year: 2400 },
  business: { month: 200, year: 1920 },
};

export const EXTRA_PROPERTY_LOOKUP_KEYS: Record<PaidPlan, Record<ExtraPropertyInterval, string>> = {
  pro: {
    month: 'hostfi_pro_extra_property_monthly',
    year: 'hostfi_pro_extra_property_yearly',
  },
  business: {
    month: 'hostfi_business_extra_property_monthly',
    year: 'hostfi_business_extra_property_yearly',
  },
};

export const EXTRA_PROPERTY_PRODUCTS: Record<PaidPlan, { id: string; name: string }> = {
  pro: { id: 'hostfi_pro_extra_property', name: 'Pro extra property' },
  business: { id: 'hostfi_business_extra_property', name: 'Business extra property' },
};

const ALL_LOOKUP_KEYS = new Set<string>(
  Object.values(EXTRA_PROPERTY_LOOKUP_KEYS).flatMap((byInterval) => Object.values(byInterval))
);
const ALL_PRODUCT_IDS = new Set<string>(Object.values(EXTRA_PROPERTY_PRODUCTS).map((p) => p.id));

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

export function includedProperties(plan: Plan): number {
  return PROPERTY_LIMITS[plan];
}

export function extraPropertyQuantity(plan: Plan, propertyCount: number): number {
  if (plan === 'free') return 0;
  return Math.max(0, Math.floor(propertyCount) - includedProperties(plan));
}

export interface PropertyAllowance {
  /** Properties covered by the base plan price. */
  included: number;
  /** Most properties the account may have right now. */
  max: number;
  /** True when properties above `included` can be billed through Stripe. */
  billable: boolean;
}

/**
 * Free accounts and paid accounts without a live Stripe subscription (comped or
 * internal accounts) are hard-capped at the included count because nothing can be
 * billed. Paid accounts with a live subscription may go above it, up to a sanity ceiling.
 */
export function propertyAllowance(params: { plan: Plan; hasLiveSubscription: boolean }): PropertyAllowance {
  const included = includedProperties(params.plan);
  const billable = params.plan !== 'free' && params.hasLiveSubscription;
  return {
    included,
    max: billable ? Math.max(included, MAX_PROPERTIES_CEILING) : included,
    billable,
  };
}

/** Live = the profile points at a Stripe subscription that is active, trialing or past due. */
export function profileHasLiveSubscription(
  profile: { stripe_subscription_id?: string | null; subscription_status?: string | null } | null | undefined
): boolean {
  if (!profile?.stripe_subscription_id) return false;
  const status = profile.subscription_status;
  return status === 'active' || status === 'trialing' || status === 'past_due';
}

export function extraPropertyPriceCents(plan: PaidPlan, interval: ExtraPropertyInterval): number {
  return EXTRA_PROPERTY_PRICE_CENTS[plan][interval];
}

/** "$2.50/month" or "$24/year". */
export function formatExtraPropertyPrice(plan: PaidPlan, interval: ExtraPropertyInterval): string {
  const cents = extraPropertyPriceCents(plan, interval);
  const dollars = cents / 100;
  const text = Number.isInteger(dollars) ? String(dollars) : dollars.toFixed(2);
  return `$${text}/${interval === 'year' ? 'year' : 'month'}`;
}

// ---------------------------------------------------------------------------
// Stripe helpers
// ---------------------------------------------------------------------------

const priceIdCache = new Map<string, string>();

/** Test hook. */
export function resetExtraPropertyPriceCache() {
  priceIdCache.clear();
}

async function findActivePriceByLookupKey(stripe: Stripe, lookupKey: string): Promise<string | null> {
  const found = await stripe.prices.list({ lookup_keys: [lookupKey], active: true, limit: 1 });
  return found.data[0]?.id ?? null;
}

/**
 * Find (or create) the Stripe price for one extra property on a plan + interval.
 * Prices are found by lookup_key; the Product has a fixed custom id.
 */
export async function ensureExtraPropertyPrice(
  stripe: Stripe,
  plan: PaidPlan,
  interval: ExtraPropertyInterval
): Promise<string> {
  const lookupKey = EXTRA_PROPERTY_LOOKUP_KEYS[plan][interval];
  const cached = priceIdCache.get(lookupKey);
  if (cached) return cached;

  const existing = await findActivePriceByLookupKey(stripe, lookupKey);
  if (existing) {
    priceIdCache.set(lookupKey, existing);
    return existing;
  }

  const product = EXTRA_PROPERTY_PRODUCTS[plan];
  try {
    await stripe.products.retrieve(product.id);
  } catch (err) {
    if ((err as { code?: string })?.code !== 'resource_missing') throw err;
    try {
      await stripe.products.create(
        { id: product.id, name: product.name },
        { idempotencyKey: `hostfi-product:${product.id}` }
      );
    } catch (createErr) {
      // Another request may have created it between our retrieve and create.
      try {
        await stripe.products.retrieve(product.id);
      } catch {
        throw createErr;
      }
    }
  }

  try {
    const price = await stripe.prices.create(
      {
        product: product.id,
        currency: 'usd',
        unit_amount: EXTRA_PROPERTY_PRICE_CENTS[plan][interval],
        recurring: { interval },
        lookup_key: lookupKey,
        nickname: `${product.name} (${interval === 'year' ? 'yearly' : 'monthly'})`,
      },
      { idempotencyKey: `hostfi-price:${lookupKey}` }
    );
    priceIdCache.set(lookupKey, price.id);
    return price.id;
  } catch (err) {
    // lookup_key conflict: another request created the price first.
    const raced = await findActivePriceByLookupKey(stripe, lookupKey);
    if (raced) {
      priceIdCache.set(lookupKey, raced);
      return raced;
    }
    throw err;
  }
}

type SubscriptionItem = Stripe.SubscriptionItem;

function productIdOf(item: SubscriptionItem): string | null {
  const product = item.price?.product;
  if (!product) return null;
  return typeof product === 'string' ? product : product.id;
}

export function isExtraPropertyItem(item: SubscriptionItem): boolean {
  const lookupKey = item.price?.lookup_key;
  if (lookupKey && ALL_LOOKUP_KEYS.has(lookupKey)) return true;
  const productId = productIdOf(item);
  return Boolean(productId && ALL_PRODUCT_IDS.has(productId));
}

/** The plan line (not the extra-property line) of a subscription. */
export function baseItemOf(subscription: Stripe.Subscription): SubscriptionItem | null {
  return subscription.items?.data?.find((item) => !isExtraPropertyItem(item)) ?? null;
}

export function extraItemOf(subscription: Stripe.Subscription): SubscriptionItem | null {
  return subscription.items?.data?.find((item) => isExtraPropertyItem(item)) ?? null;
}

export type ReconcileAction = 'none' | 'created' | 'updated' | 'deleted';

export interface ReconcileResult {
  action: ReconcileAction;
  quantity: number;
  previousQuantity: number;
}

/**
 * Make the subscription's extra-property line match the property count.
 * No-op when it already matches, so it is safe to call from webhooks (updating a
 * subscription fires another subscription.updated event, which then does nothing).
 * Pass a freshly retrieved subscription, not a webhook snapshot: a stale item list
 * could try to add a second extra-property line.
 *
 * No custom idempotency keys: the outcome is decided by comparing current state, and
 * the Stripe SDK already adds its own keys when it retries a request. A key tied to
 * the target quantity would make a later, legitimate change back to that quantity
 * replay the old response and do nothing.
 */
export async function reconcileExtraProperties(
  stripe: Stripe,
  subscription: Stripe.Subscription,
  plan: Plan,
  propertyCount: number
): Promise<ReconcileResult> {
  const extraItem = extraItemOf(subscription);
  const previousQuantity = extraItem?.quantity ?? 0;

  if (plan === 'free') {
    return { action: 'none', quantity: previousQuantity, previousQuantity };
  }

  const desired = extraPropertyQuantity(plan, propertyCount);

  if (desired === 0) {
    if (!extraItem) return { action: 'none', quantity: 0, previousQuantity: 0 };
    await stripe.subscriptionItems.del(extraItem.id, { proration_behavior: 'create_prorations' });
    return { action: 'deleted', quantity: 0, previousQuantity };
  }

  const interval = baseItemOf(subscription)?.price?.recurring?.interval;
  if (interval !== 'month' && interval !== 'year') {
    // Unknown billing interval: leave the subscription alone rather than guess.
    return { action: 'none', quantity: previousQuantity, previousQuantity };
  }

  const priceId = await ensureExtraPropertyPrice(stripe, plan, interval);

  if (!extraItem) {
    await stripe.subscriptionItems.create({
      subscription: subscription.id,
      price: priceId,
      quantity: desired,
      proration_behavior: 'create_prorations',
    });
    return { action: 'created', quantity: desired, previousQuantity: 0 };
  }

  if (extraItem.price?.id === priceId && previousQuantity === desired) {
    return { action: 'none', quantity: desired, previousQuantity };
  }

  await stripe.subscriptionItems.update(extraItem.id, {
    price: priceId,
    quantity: desired,
    proration_behavior: 'create_prorations',
  });
  return { action: 'updated', quantity: desired, previousQuantity };
}
