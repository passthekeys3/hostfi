import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => {
  process.env.STRIPE_PRO_MONTHLY_PRICE_ID = 'price_live_pro_mo';
  process.env.STRIPE_PRO_ANNUAL_PRICE_ID = 'price_live_pro_yr';
  process.env.STRIPE_BUSINESS_MONTHLY_PRICE_ID = 'price_live_biz_mo';
  process.env.STRIPE_BUSINESS_ANNUAL_PRICE_ID = 'price_live_biz_yr';
  return {
    stripe: {
      subscriptions: { retrieve: vi.fn(), update: vi.fn() },
      customers: { retrieve: vi.fn() },
      prices: { list: vi.fn(), create: vi.fn() },
    },
  };
});

import { changeSubscriptionPlan } from '../plan-change';
import { resetExtraPropertyPriceCache } from '../extra-properties';
import type Stripe from 'stripe';

interface Db {
  profile: Record<string, unknown>;
  properties: number;
  profileUpdates: Record<string, unknown>[];
}

function makeDb(state: Db) {
  return {
    from(table: string) {
      const ctx = { op: 'select', head: false, payload: undefined as Record<string, unknown> | undefined };
      const resolve = () => {
        if (table === 'profiles') {
          if (ctx.op === 'update') {
            state.profileUpdates.push(ctx.payload!);
            return { error: null };
          }
          return { data: state.profile, error: null };
        }
        return { count: state.properties, error: null };
      };
      const chain: Record<string, unknown> = {
        select: (_c?: string, opts?: { head?: boolean }) => {
          ctx.head = Boolean(opts?.head);
          return chain;
        },
        update: (payload: Record<string, unknown>) => {
          ctx.op = 'update';
          ctx.payload = payload;
          return chain;
        },
        eq: () => chain,
        or: () => chain,
        single: () => Promise.resolve(resolve()),
        then: (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) =>
          Promise.resolve(resolve()).then(res, rej),
      };
      return chain;
    },
  };
}

const EXTRA_KEYS: Record<string, string> = {
  pro_month: 'hostfi_pro_extra_property_monthly',
  pro_year: 'hostfi_pro_extra_property_yearly',
  business_month: 'hostfi_business_extra_property_monthly',
  business_year: 'hostfi_business_extra_property_yearly',
};

function baseItem(priceId: string, interval: 'month' | 'year' = 'month') {
  return { id: 'si_base', price: { id: priceId, recurring: { interval } } };
}
function extraItem(lookupKey: string, quantity: number) {
  return { id: 'si_extra', quantity, price: { id: `price_${lookupKey}`, lookup_key: lookupKey } };
}
function sub(items: unknown[], over: Record<string, unknown> = {}) {
  return { id: 'sub_1', status: 'active', customer: 'cus_1', metadata: {}, items: { data: items }, ...over };
}

function makeProfile(plan: string, status = 'active') {
  return { plan, stripe_subscription_id: 'sub_1', subscription_status: status };
}

const stripe = h.stripe as unknown as Stripe;

function run(db: Db, plan: 'pro' | 'business', billing: 'monthly' | 'annual') {
  return changeSubscriptionPlan(stripe, makeDb(db) as never, 'u1', { plan, billing });
}

function updateArgs() {
  return h.stripe.subscriptions.update.mock.calls[0];
}

beforeEach(() => {
  vi.clearAllMocks();
  resetExtraPropertyPriceCache();
  h.stripe.prices.list.mockImplementation(async ({ lookup_keys }: { lookup_keys: string[] }) => ({
    data: [{ id: `price_${lookup_keys[0]}` }],
  }));
  // Echo the requested items back as the updated subscription.
  h.stripe.subscriptions.update.mockImplementation(
    async (_id: string, params: { items: { id?: string; price?: string; deleted?: boolean }[] }) =>
      sub(params.items.filter((i) => !i.deleted).map((i) => ({ id: i.id ?? 'si_new', price: { id: i.price } })))
  );
});

describe('changeSubscriptionPlan', () => {
  it('upgrades Pro to Business with extras: swaps both prices and recalculates the quantity from 25 included', async () => {
    h.stripe.subscriptions.retrieve.mockResolvedValue(
      sub([baseItem('price_live_pro_mo'), extraItem(EXTRA_KEYS.pro_month, 15)])
    );
    const db: Db = { profile: makeProfile('pro'), properties: 30, profileUpdates: [] };

    const result = await run(db, 'business', 'monthly');

    const [id, params] = updateArgs();
    expect(id).toBe('sub_1');
    expect(params.items).toEqual([
      { id: 'si_base', price: 'price_live_biz_mo' },
      { id: 'si_extra', price: `price_${EXTRA_KEYS.business_month}`, quantity: 5 },
    ]);
    expect(params.proration_behavior).toBe('create_prorations');
    expect(params.metadata).toEqual({ plan: 'business', billing: 'monthly' });
    expect(params.trial_end).toBeUndefined();
    expect(result).toEqual({ ok: true, plan: 'business', billing: 'monthly', subscriptionStatus: 'active' });
    expect(db.profileUpdates[0]).toMatchObject({ plan: 'business', subscription_status: 'active' });
  });

  it('downgrades Business to Pro: extras grow because Pro includes only 10', async () => {
    h.stripe.subscriptions.retrieve.mockResolvedValue(
      sub([baseItem('price_live_biz_mo'), extraItem(EXTRA_KEYS.business_month, 5)])
    );
    const db: Db = { profile: makeProfile('business'), properties: 30, profileUpdates: [] };

    const result = await run(db, 'pro', 'monthly');

    expect(updateArgs()[1].items).toEqual([
      { id: 'si_base', price: 'price_live_pro_mo' },
      { id: 'si_extra', price: `price_${EXTRA_KEYS.pro_month}`, quantity: 20 },
    ]);
    expect(result).toMatchObject({ ok: true, plan: 'pro' });
  });

  it('switching monthly to yearly swaps both prices', async () => {
    h.stripe.subscriptions.retrieve.mockResolvedValue(
      sub([baseItem('price_live_pro_mo'), extraItem(EXTRA_KEYS.pro_month, 2)])
    );
    const db: Db = { profile: makeProfile('pro'), properties: 12, profileUpdates: [] };

    const result = await run(db, 'pro', 'annual');

    expect(updateArgs()[1].items).toEqual([
      { id: 'si_base', price: 'price_live_pro_yr' },
      { id: 'si_extra', price: `price_${EXTRA_KEYS.pro_year}`, quantity: 2 },
    ]);
    expect(updateArgs()[1].metadata).toEqual({ plan: 'pro', billing: 'annual' });
    expect(result).toMatchObject({ ok: true, plan: 'pro', billing: 'annual' });
  });

  it('deletes the extra line when the new plan covers every property', async () => {
    h.stripe.subscriptions.retrieve.mockResolvedValue(
      sub([baseItem('price_live_pro_mo'), extraItem(EXTRA_KEYS.pro_month, 5)])
    );
    const db: Db = { profile: makeProfile('pro'), properties: 15, profileUpdates: [] };

    await run(db, 'business', 'monthly');

    expect(updateArgs()[1].items).toEqual([
      { id: 'si_base', price: 'price_live_biz_mo' },
      { id: 'si_extra', deleted: true },
    ]);
  });

  it('adds an extra line when the subscription has none and the new plan needs one', async () => {
    h.stripe.subscriptions.retrieve.mockResolvedValue(sub([baseItem('price_live_biz_mo')]));
    const db: Db = { profile: makeProfile('business'), properties: 12, profileUpdates: [] };

    await run(db, 'pro', 'monthly');

    expect(updateArgs()[1].items).toEqual([
      { id: 'si_base', price: 'price_live_pro_mo' },
      { price: `price_${EXTRA_KEYS.pro_month}`, quantity: 2 },
    ]);
  });

  it('adds no extra line when none is needed', async () => {
    h.stripe.subscriptions.retrieve.mockResolvedValue(sub([baseItem('price_live_pro_mo')]));
    const db: Db = { profile: makeProfile('pro'), properties: 5, profileUpdates: [] };

    await run(db, 'business', 'annual');

    expect(updateArgs()[1].items).toEqual([{ id: 'si_base', price: 'price_live_biz_yr' }]);
  });

  it('returns 400 when there is no live subscription', async () => {
    const db: Db = {
      profile: { plan: 'pro', stripe_subscription_id: null, subscription_status: 'active' },
      properties: 1,
      profileUpdates: [],
    };
    const result = await run(db, 'business', 'monthly');
    expect(result).toMatchObject({ ok: false, status: 400 });
    expect(h.stripe.subscriptions.retrieve).not.toHaveBeenCalled();
  });

  it('returns 400 for a canceled profile status', async () => {
    const db: Db = { profile: makeProfile('pro', 'canceled'), properties: 1, profileUpdates: [] };
    expect(await run(db, 'business', 'monthly')).toMatchObject({ ok: false, status: 400 });
  });

  it('refuses trialing -> Business without a card (409) and does not update', async () => {
    h.stripe.subscriptions.retrieve.mockResolvedValue(
      sub([baseItem('price_live_pro_mo')], { status: 'trialing', default_payment_method: null })
    );
    h.stripe.customers.retrieve.mockResolvedValue({ id: 'cus_1', invoice_settings: { default_payment_method: null } });
    const db: Db = { profile: makeProfile('pro', 'trialing'), properties: 3, profileUpdates: [] };

    const result = await run(db, 'business', 'monthly');

    expect(result).toEqual({
      ok: false,
      status: 409,
      error: 'Add a card before switching to Business; switching ends your free trial.',
    });
    expect(h.stripe.subscriptions.update).not.toHaveBeenCalled();
  });

  it('ends the trial now when trialing -> Business and the customer has a default card', async () => {
    h.stripe.subscriptions.retrieve.mockResolvedValue(
      sub([baseItem('price_live_pro_mo')], { status: 'trialing', default_payment_method: null })
    );
    h.stripe.customers.retrieve.mockResolvedValue({ id: 'cus_1', invoice_settings: { default_payment_method: 'pm_1' } });
    const db: Db = { profile: makeProfile('pro', 'trialing'), properties: 3, profileUpdates: [] };

    const result = await run(db, 'business', 'monthly');

    expect(updateArgs()[1].trial_end).toBe('now');
    expect(result).toMatchObject({ ok: true, plan: 'business' });
  });

  it('accepts a subscription-level default payment method', async () => {
    h.stripe.subscriptions.retrieve.mockResolvedValue(
      sub([baseItem('price_live_pro_mo')], { status: 'trialing', default_payment_method: 'pm_sub' })
    );
    const db: Db = { profile: makeProfile('pro', 'trialing'), properties: 3, profileUpdates: [] };

    await run(db, 'business', 'monthly');

    expect(h.stripe.customers.retrieve).not.toHaveBeenCalled();
    expect(updateArgs()[1].trial_end).toBe('now');
  });

  it('keeps the trial when switching interval on Pro while trialing', async () => {
    h.stripe.subscriptions.retrieve.mockResolvedValue(
      sub([baseItem('price_live_pro_mo')], { status: 'trialing' })
    );
    h.stripe.subscriptions.update.mockResolvedValue(sub([baseItem('price_live_pro_yr', 'year')], { status: 'trialing' }));
    const db: Db = { profile: makeProfile('pro', 'trialing'), properties: 3, profileUpdates: [] };

    const result = await run(db, 'pro', 'annual');

    expect(updateArgs()[1].trial_end).toBeUndefined();
    expect(h.stripe.customers.retrieve).not.toHaveBeenCalled();
    expect(result).toMatchObject({ ok: true, plan: 'pro', billing: 'annual', subscriptionStatus: 'trialing' });
  });

  it('returns unchanged without calling Stripe update when the base price already matches', async () => {
    h.stripe.subscriptions.retrieve.mockResolvedValue(sub([baseItem('price_live_pro_mo')]));
    const db: Db = { profile: makeProfile('pro'), properties: 3, profileUpdates: [] };

    const result = await run(db, 'pro', 'monthly');

    expect(result).toEqual({ ok: true, unchanged: true });
    expect(h.stripe.subscriptions.update).not.toHaveBeenCalled();
  });
});
