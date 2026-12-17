import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const h = vi.hoisted(() => {
  process.env.STRIPE_PRO_MONTHLY_PRICE_ID = 'price_live_pro_mo';
  process.env.STRIPE_PRO_ANNUAL_PRICE_ID = 'price_live_pro_yr';
  process.env.STRIPE_BUSINESS_MONTHLY_PRICE_ID = 'price_live_biz_mo';
  process.env.STRIPE_BUSINESS_ANNUAL_PRICE_ID = 'price_live_biz_yr';
  process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test';
  return {
    stripe: {
      customers: { retrieve: vi.fn(), list: vi.fn(), create: vi.fn() },
      subscriptions: { list: vi.fn(), retrieve: vi.fn() },
      checkout: { sessions: { list: vi.fn(), create: vi.fn(), expire: vi.fn() } },
      billingPortal: { sessions: { create: vi.fn() } },
      prices: { list: vi.fn(), create: vi.fn() },
      webhooks: { constructEvent: vi.fn() },
    },
    reconcile: vi.fn(),
    db: null as unknown,
  };
});

vi.mock('@/lib/stripe', async () => {
  const actual = await vi.importActual<typeof import('@/lib/stripe')>('@/lib/stripe');
  return { ...actual, stripe: h.stripe };
});
vi.mock('@/lib/extra-properties', async () => {
  const actual = await vi.importActual<typeof import('@/lib/extra-properties')>('@/lib/extra-properties');
  return { ...actual, reconcileExtraProperties: h.reconcile };
});
vi.mock('@/lib/rate-limit', () => ({
  createAsyncRateLimiter: () => async () => false,
  createRateLimiter: () => () => false,
}));
vi.mock('@/lib/auth', () => ({
  authenticateRequest: async () => ({ userId: 'u1', email: 'host@example.com' }),
}));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'u1', email: 'host@example.com' } } }) } }),
}));
vi.mock('@/lib/supabase/service', () => ({ getServiceClient: () => h.db }));

interface DbState {
  profile: Record<string, unknown>;
  properties: number;
  inserted: Record<string, unknown>[];
  deleted: number;
}

function makeDb(state: DbState) {
  return {
    from(table: string) {
      const ctx: { op: string; head: boolean; row?: Record<string, unknown> } = { op: 'select', head: false };
      const resolve = () => {
        if (table === 'profiles') {
          if (ctx.op === 'update') return { data: [{ id: 'u1' }], error: null };
          return { data: state.profile, error: null };
        }
        if (ctx.op === 'insert') {
          state.properties++;
          state.inserted.push(ctx.row!);
          return { data: { id: 'p_new', ...ctx.row }, error: null };
        }
        if (ctx.op === 'delete') {
          state.deleted++;
          state.properties--;
          return { error: null };
        }
        if (ctx.head) return { count: state.properties, error: null };
        return { data: { id: 'p1' }, error: null };
      };
      const chain: Record<string, unknown> = {
        select: (_cols?: string, opts?: { head?: boolean }) => {
          if (ctx.op === 'select') ctx.head = Boolean(opts?.head);
          return chain;
        },
        insert: (row: Record<string, unknown>) => { ctx.op = 'insert'; ctx.row = row; return chain; },
        update: () => { ctx.op = 'update'; return chain; },
        delete: () => { ctx.op = 'delete'; return chain; },
        eq: () => chain,
        single: () => Promise.resolve(resolve()),
        then: (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => Promise.resolve(resolve()).then(res, rej),
      };
      return chain;
    },
  };
}

function freshState(over: Partial<DbState> = {}): DbState {
  return {
    profile: { plan: 'free', stripe_customer_id: 'cus_1', stripe_subscription_id: null, subscription_status: 'active' },
    properties: 0,
    inserted: [],
    deleted: 0,
    ...over,
  };
}

function req(url: string, body: unknown) {
  return new NextRequest(url, { method: 'POST', body: JSON.stringify(body) });
}

const sub = (over: Record<string, unknown> = {}) => ({
  id: 'sub_1',
  status: 'active',
  customer: 'cus_1',
  metadata: { userId: 'u1' },
  items: { data: [{ id: 'si_b', price: { id: 'price_live_pro_mo', recurring: { interval: 'month' } } }] },
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'info').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  h.reconcile.mockResolvedValue({ action: 'none', quantity: 0, previousQuantity: 0 });
});

describe('POST /api/stripe/checkout (trial)', () => {
  async function post(body: Record<string, unknown>) {
    const { POST } = await import('../stripe/checkout/route');
    return POST(req('https://hostfi.ai/api/stripe/checkout', body));
  }

  function noHistory() {
    h.stripe.customers.retrieve.mockResolvedValue({ id: 'cus_1' });
    h.stripe.customers.list.mockResolvedValue({ data: [] });
    h.stripe.subscriptions.list.mockResolvedValue({ data: [] });
    h.stripe.checkout.sessions.list.mockResolvedValue({ data: [] });
    h.stripe.checkout.sessions.create.mockResolvedValue({ url: 'https://checkout.stripe.com/c/1' });
  }

  it('creates a 14-day no-card Pro trial session', async () => {
    h.db = makeDb(freshState());
    noHistory();
    const res = await post({ plan: 'pro', billing: 'monthly', trial: true });
    expect(res.status).toBe(200);
    const params = h.stripe.checkout.sessions.create.mock.calls[0][0];
    expect(params.subscription_data.trial_period_days).toBe(14);
    expect(params.subscription_data.trial_settings).toEqual({ end_behavior: { missing_payment_method: 'cancel' } });
    expect(params.subscription_data.metadata.trial).toBe('true');
    expect(params.metadata.trial).toBe('true');
    expect(params.payment_method_collection).toBe('if_required');
    expect(params).not.toHaveProperty('payment_method_types');
    expect(params.line_items).toEqual([{ price: 'price_live_pro_mo', quantity: 1 }]);
  });

  it('does not add trial params to a normal checkout', async () => {
    h.db = makeDb(freshState());
    noHistory();
    await post({ plan: 'pro', billing: 'monthly' });
    const params = h.stripe.checkout.sessions.create.mock.calls[0][0];
    expect(params.subscription_data.trial_period_days).toBeUndefined();
    expect(params.payment_method_collection).toBeUndefined();
    expect(params.metadata.trial).toBeUndefined();
  });

  it('refuses the trial when the customer already had a subscription', async () => {
    h.db = makeDb(freshState());
    noHistory();
    h.stripe.subscriptions.list.mockResolvedValue({ data: [{ id: 'sub_old', status: 'canceled' }] });
    const res = await post({ plan: 'pro', billing: 'monthly', trial: true });
    expect(res.status).toBe(409);
    expect(h.stripe.checkout.sessions.create).not.toHaveBeenCalled();
  });

  it('refuses the trial for Business', async () => {
    h.db = makeDb(freshState());
    noHistory();
    const res = await post({ plan: 'business', billing: 'monthly', trial: true });
    expect(res.status).toBe(400);
    expect(h.stripe.checkout.sessions.create).not.toHaveBeenCalled();
  });

  it('does not reuse a non-trial open session for a trial request', async () => {
    h.db = makeDb(freshState());
    noHistory();
    h.stripe.checkout.sessions.list.mockResolvedValue({
      data: [{ id: 'cs_old', mode: 'subscription', metadata: { plan: 'pro', billing: 'monthly' }, expires_at: 9999999999, url: 'https://old' }],
    });
    await post({ plan: 'pro', billing: 'monthly', trial: true });
    expect(h.stripe.checkout.sessions.expire).toHaveBeenCalledWith('cs_old');
    expect(h.stripe.checkout.sessions.create).toHaveBeenCalled();
  });

  it('adds the extra-property line when the user already has more than 10 properties', async () => {
    h.db = makeDb(freshState({ properties: 12 }));
    noHistory();
    h.stripe.prices.list.mockResolvedValue({ data: [{ id: 'price_extra_mo' }] });
    await post({ plan: 'pro', billing: 'monthly', trial: true });
    const params = h.stripe.checkout.sessions.create.mock.calls[0][0];
    expect(params.line_items).toEqual([
      { price: 'price_live_pro_mo', quantity: 1 },
      { price: 'price_extra_mo', quantity: 2 },
    ]);
  });
});

describe('POST /api/properties (extra properties)', () => {
  const body = { name: 'Beach house', property_type: 'str', city: 'Venice', state: 'CA' };
  async function post() {
    const { POST } = await import('../properties/route');
    return POST(req('https://hostfi.ai/api/properties', body));
  }
  const paid = (over: Record<string, unknown> = {}) => ({
    plan: 'pro', stripe_customer_id: 'cus_1', stripe_subscription_id: 'sub_1', subscription_status: 'active', ...over,
  });

  it('inserts above the included count with a live subscription and reconciles', async () => {
    const state = freshState({ profile: paid(), properties: 10 });
    h.db = makeDb(state);
    h.stripe.subscriptions.retrieve.mockResolvedValue(sub());
    const res = await post();
    expect(res.status).toBe(200);
    expect(state.inserted).toHaveLength(1);
    expect(h.reconcile).toHaveBeenCalledTimes(1);
    expect(h.reconcile.mock.calls[0][2]).toBe('pro');
    expect(h.reconcile.mock.calls[0][3]).toBe(11);
  });

  it('does not touch Stripe while under the included count', async () => {
    const state = freshState({ profile: paid(), properties: 4 });
    h.db = makeDb(state);
    const res = await post();
    expect(res.status).toBe(200);
    expect(h.reconcile).not.toHaveBeenCalled();
  });

  it('deletes the new property and returns an error when Stripe fails', async () => {
    const state = freshState({ profile: paid(), properties: 10 });
    h.db = makeDb(state);
    h.stripe.subscriptions.retrieve.mockResolvedValue(sub());
    h.reconcile.mockRejectedValue(new Error('stripe down'));
    const res = await post();
    expect(res.status).toBe(502);
    expect((await res.json()).error).toBe("We couldn't update your billing for the extra property. Try again.");
    expect(state.deleted).toBe(1);
    expect(state.properties).toBe(10);
  });

  it('rejects free accounts over 3', async () => {
    const state = freshState({ properties: 3 });
    h.db = makeDb(state);
    const res = await post();
    expect(res.status).toBe(403);
    expect(state.inserted).toHaveLength(0);
  });

  it('rejects comped paid accounts (no subscription) over the included count', async () => {
    const state = freshState({
      profile: { plan: 'pro', stripe_customer_id: null, stripe_subscription_id: null, subscription_status: 'active' },
      properties: 10,
    });
    h.db = makeDb(state);
    const res = await post();
    expect(res.status).toBe(403);
    expect(state.inserted).toHaveLength(0);
    expect(h.reconcile).not.toHaveBeenCalled();
  });
});

describe('POST /api/stripe/webhook (extra properties)', () => {
  it('reconciles extra properties with the property count on subscription.updated', async () => {
    const state = freshState({ properties: 13 });
    h.db = makeDb(state);
    const subscription = sub();
    h.stripe.subscriptions.retrieve.mockResolvedValue(subscription);
    h.stripe.webhooks.constructEvent.mockReturnValue({
      id: 'evt_1',
      type: 'customer.subscription.updated',
      data: { object: subscription },
    });
    const { POST } = await import('../stripe/webhook/route');
    const res = await POST(
      new NextRequest('https://hostfi.ai/api/stripe/webhook', {
        method: 'POST',
        body: '{}',
        headers: { 'stripe-signature': 'sig' },
      })
    );
    expect(res.status).toBe(200);
    expect(h.reconcile).toHaveBeenCalledWith(h.stripe, subscription, 'pro', 13);
  });

  it('does not reconcile canceled subscriptions', async () => {
    h.db = makeDb(freshState({ properties: 13 }));
    h.stripe.subscriptions.list.mockResolvedValue({ data: [] });
    h.stripe.webhooks.constructEvent.mockReturnValue({
      id: 'evt_2',
      type: 'customer.subscription.updated',
      data: { object: sub({ status: 'canceled' }) },
    });
    const { POST } = await import('../stripe/webhook/route');
    const res = await POST(
      new NextRequest('https://hostfi.ai/api/stripe/webhook', {
        method: 'POST',
        body: '{}',
        headers: { 'stripe-signature': 'sig' },
      })
    );
    expect(res.status).toBe(200);
    expect(h.reconcile).not.toHaveBeenCalled();
  });
});
