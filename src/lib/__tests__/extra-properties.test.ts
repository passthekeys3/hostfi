import { describe, it, expect, vi, beforeEach } from 'vitest';
import type Stripe from 'stripe';
import {
  EXTRA_PROPERTY_LOOKUP_KEYS,
  MAX_PROPERTIES_CEILING,
  baseItemOf,
  ensureExtraPropertyPrice,
  extraPropertyQuantity,
  formatExtraPropertyPrice,
  includedProperties,
  isExtraPropertyItem,
  propertyAllowance,
  reconcileExtraProperties,
  resetExtraPropertyPriceCache,
} from '@/lib/extra-properties';

function item(id: string, priceId: string, opts: { lookupKey?: string | null; product?: string; interval?: 'month' | 'year'; quantity?: number } = {}) {
  return {
    id,
    quantity: opts.quantity ?? 1,
    price: {
      id: priceId,
      lookup_key: opts.lookupKey ?? null,
      product: opts.product ?? 'prod_base',
      recurring: { interval: opts.interval ?? 'month' },
    },
  } as unknown as Stripe.SubscriptionItem;
}

function sub(items: Stripe.SubscriptionItem[]) {
  return { id: 'sub_1', status: 'active', items: { data: items } } as unknown as Stripe.Subscription;
}

function mockStripe() {
  return {
    prices: { list: vi.fn(), create: vi.fn() },
    products: { retrieve: vi.fn(), create: vi.fn() },
    subscriptionItems: { create: vi.fn().mockResolvedValue({}), update: vi.fn().mockResolvedValue({}), del: vi.fn().mockResolvedValue({}) },
  };
}

beforeEach(() => resetExtraPropertyPriceCache());

describe('quantity and allowance', () => {
  it('computes included and extra quantities per plan', () => {
    expect(includedProperties('pro')).toBe(10);
    expect(extraPropertyQuantity('pro', 10)).toBe(0);
    expect(extraPropertyQuantity('pro', 12)).toBe(2);
    expect(extraPropertyQuantity('business', 25)).toBe(0);
    expect(extraPropertyQuantity('business', 30)).toBe(5);
    expect(extraPropertyQuantity('free', 8)).toBe(0);
    expect(extraPropertyQuantity('pro', 0)).toBe(0);
  });

  it('hard-caps free and paid accounts without a live subscription', () => {
    expect(propertyAllowance({ plan: 'free', hasLiveSubscription: false })).toEqual({ included: 3, max: 3, billable: false });
    expect(propertyAllowance({ plan: 'free', hasLiveSubscription: true })).toEqual({ included: 3, max: 3, billable: false });
    expect(propertyAllowance({ plan: 'pro', hasLiveSubscription: false })).toEqual({ included: 10, max: 10, billable: false });
    expect(propertyAllowance({ plan: 'business', hasLiveSubscription: false })).toEqual({ included: 25, max: 25, billable: false });
  });

  it('allows paid plans with a live subscription up to the ceiling', () => {
    expect(propertyAllowance({ plan: 'pro', hasLiveSubscription: true })).toEqual({ included: 10, max: MAX_PROPERTIES_CEILING, billable: true });
    expect(propertyAllowance({ plan: 'business', hasLiveSubscription: true }).max).toBe(MAX_PROPERTIES_CEILING);
  });

  it('formats prices', () => {
    expect(formatExtraPropertyPrice('pro', 'month')).toBe('$2.50/month');
    expect(formatExtraPropertyPrice('pro', 'year')).toBe('$24/year');
    expect(formatExtraPropertyPrice('business', 'month')).toBe('$2/month');
    expect(formatExtraPropertyPrice('business', 'year')).toBe('$19.20/year');
  });
});

describe('item detection', () => {
  it('recognizes extra items by lookup key or product id', () => {
    expect(isExtraPropertyItem(item('si_x', 'price_x', { lookupKey: 'hostfi_pro_extra_property_monthly' }))).toBe(true);
    expect(isExtraPropertyItem(item('si_x', 'price_x', { product: 'hostfi_business_extra_property' }))).toBe(true);
    expect(isExtraPropertyItem(item('si_b', 'price_b'))).toBe(false);
  });

  it('finds the base item regardless of order', () => {
    const extra = item('si_x', 'price_x', { lookupKey: 'hostfi_pro_extra_property_monthly' });
    const base = item('si_b', 'price_b');
    expect(baseItemOf(sub([extra, base]))?.id).toBe('si_b');
  });
});

describe('ensureExtraPropertyPrice', () => {
  it('returns and caches a price found by lookup_key', async () => {
    const stripe = mockStripe();
    stripe.prices.list.mockResolvedValue({ data: [{ id: 'price_found' }] });
    const s = stripe as unknown as Stripe;
    expect(await ensureExtraPropertyPrice(s, 'pro', 'month')).toBe('price_found');
    expect(await ensureExtraPropertyPrice(s, 'pro', 'month')).toBe('price_found');
    expect(stripe.prices.list).toHaveBeenCalledTimes(1);
    expect(stripe.prices.list).toHaveBeenCalledWith(expect.objectContaining({ lookup_keys: ['hostfi_pro_extra_property_monthly'], active: true }));
    expect(stripe.prices.create).not.toHaveBeenCalled();
  });

  it('creates the product and price when missing', async () => {
    const stripe = mockStripe();
    stripe.prices.list.mockResolvedValue({ data: [] });
    stripe.products.retrieve.mockRejectedValue({ code: 'resource_missing' });
    stripe.products.create.mockResolvedValue({});
    stripe.prices.create.mockResolvedValue({ id: 'price_new' });

    expect(await ensureExtraPropertyPrice(stripe as unknown as Stripe, 'business', 'year')).toBe('price_new');
    expect(stripe.products.create).toHaveBeenCalledWith({ id: 'hostfi_business_extra_property', name: 'Business extra property' }, expect.anything());
    expect(stripe.prices.create).toHaveBeenCalledWith(
      {
        product: 'hostfi_business_extra_property',
        currency: 'usd',
        unit_amount: 1920,
        recurring: { interval: 'year' },
        lookup_key: EXTRA_PROPERTY_LOOKUP_KEYS.business.year,
        nickname: 'Business extra property (yearly)',
      },
      expect.anything()
    );
  });

  it('reuses an existing product', async () => {
    const stripe = mockStripe();
    stripe.prices.list.mockResolvedValue({ data: [] });
    stripe.products.retrieve.mockResolvedValue({ id: 'hostfi_pro_extra_property' });
    stripe.prices.create.mockResolvedValue({ id: 'price_new' });
    await ensureExtraPropertyPrice(stripe as unknown as Stripe, 'pro', 'year');
    expect(stripe.products.create).not.toHaveBeenCalled();
    expect(stripe.prices.create).toHaveBeenCalledWith(expect.objectContaining({ unit_amount: 2400 }), expect.anything());
  });

  it('lists again when price creation loses a lookup_key race', async () => {
    const stripe = mockStripe();
    stripe.prices.list
      .mockResolvedValueOnce({ data: [] })
      .mockResolvedValueOnce({ data: [{ id: 'price_raced' }] });
    stripe.products.retrieve.mockResolvedValue({});
    stripe.prices.create.mockRejectedValue(new Error('lookup_key already in use'));
    expect(await ensureExtraPropertyPrice(stripe as unknown as Stripe, 'pro', 'month')).toBe('price_raced');
  });

  it('throws when creation fails and no price exists', async () => {
    const stripe = mockStripe();
    stripe.prices.list.mockResolvedValue({ data: [] });
    stripe.products.retrieve.mockResolvedValue({});
    stripe.prices.create.mockRejectedValue(new Error('boom'));
    await expect(ensureExtraPropertyPrice(stripe as unknown as Stripe, 'pro', 'month')).rejects.toThrow('boom');
  });
});

describe('reconcileExtraProperties', () => {
  function setup(priceByKey: Record<string, string> = {}) {
    const stripe = mockStripe();
    stripe.prices.list.mockImplementation(async ({ lookup_keys }: { lookup_keys: string[] }) => ({
      data: [{ id: priceByKey[lookup_keys[0]] ?? `price_${lookup_keys[0]}` }],
    }));
    return stripe;
  }

  it('creates the extra item when over included', async () => {
    const stripe = setup();
    const result = await reconcileExtraProperties(stripe as unknown as Stripe, sub([item('si_b', 'price_b')]), 'pro', 12);
    expect(result).toEqual({ action: 'created', quantity: 2, previousQuantity: 0 });
    expect(stripe.subscriptionItems.create).toHaveBeenCalledWith(
      { subscription: 'sub_1', price: 'price_hostfi_pro_extra_property_monthly', quantity: 2, proration_behavior: 'create_prorations' },
      expect.objectContaining({ idempotencyKey: expect.any(String) })
    );
  });

  it('updates the quantity', async () => {
    const stripe = setup({ hostfi_pro_extra_property_monthly: 'price_x' });
    const extra = item('si_x', 'price_x', { lookupKey: 'hostfi_pro_extra_property_monthly', quantity: 2 });
    const result = await reconcileExtraProperties(stripe as unknown as Stripe, sub([item('si_b', 'price_b'), extra]), 'pro', 15);
    expect(result).toEqual({ action: 'updated', quantity: 5, previousQuantity: 2 });
    expect(stripe.subscriptionItems.update).toHaveBeenCalledWith(
      'si_x',
      { price: 'price_x', quantity: 5, proration_behavior: 'create_prorations' },
      expect.anything()
    );
  });

  it('deletes the extra item at zero', async () => {
    const stripe = setup();
    const extra = item('si_x', 'price_x', { lookupKey: 'hostfi_pro_extra_property_monthly', quantity: 2 });
    const result = await reconcileExtraProperties(stripe as unknown as Stripe, sub([extra, item('si_b', 'price_b')]), 'pro', 10);
    expect(result).toEqual({ action: 'deleted', quantity: 0, previousQuantity: 2 });
    expect(stripe.subscriptionItems.del).toHaveBeenCalledWith('si_x', { proration_behavior: 'create_prorations' }, expect.anything());
  });

  it('swaps the price when the plan changes (Pro to Business)', async () => {
    const stripe = setup({ hostfi_business_extra_property_monthly: 'price_biz_x' });
    const extra = item('si_x', 'price_pro_x', { lookupKey: 'hostfi_pro_extra_property_monthly', quantity: 15 });
    const result = await reconcileExtraProperties(stripe as unknown as Stripe, sub([item('si_b', 'price_b'), extra]), 'business', 30);
    expect(result.action).toBe('updated');
    expect(stripe.subscriptionItems.update).toHaveBeenCalledWith('si_x', expect.objectContaining({ price: 'price_biz_x', quantity: 5 }), expect.anything());
  });

  it('swaps the price when the interval changes', async () => {
    const stripe = setup({ hostfi_pro_extra_property_yearly: 'price_pro_yr_x' });
    const extra = item('si_x', 'price_pro_mo_x', { lookupKey: 'hostfi_pro_extra_property_monthly', quantity: 2 });
    const result = await reconcileExtraProperties(
      stripe as unknown as Stripe,
      sub([item('si_b', 'price_b', { interval: 'year' }), extra]),
      'pro',
      12
    );
    expect(result.action).toBe('updated');
    expect(stripe.subscriptionItems.update).toHaveBeenCalledWith('si_x', expect.objectContaining({ price: 'price_pro_yr_x', quantity: 2 }), expect.anything());
  });

  it('is a no-op when already correct', async () => {
    const stripe = setup({ hostfi_pro_extra_property_monthly: 'price_x' });
    const extra = item('si_x', 'price_x', { lookupKey: 'hostfi_pro_extra_property_monthly', quantity: 2 });
    const result = await reconcileExtraProperties(stripe as unknown as Stripe, sub([item('si_b', 'price_b'), extra]), 'pro', 12);
    expect(result.action).toBe('none');
    const none = await reconcileExtraProperties(stripe as unknown as Stripe, sub([item('si_b', 'price_b')]), 'pro', 8);
    expect(none.action).toBe('none');
    for (const fn of Object.values(stripe.subscriptionItems)) expect(fn).not.toHaveBeenCalled();
  });
});
