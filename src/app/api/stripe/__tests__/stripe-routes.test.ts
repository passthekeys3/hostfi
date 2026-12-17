import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';

const mockConstructEvent = vi.fn();
const mockCustomersRetrieve = vi.fn();
const mockCustomersList = vi.fn();
const mockCustomersCreate = vi.fn();
const mockSubscriptionsList = vi.fn();
const mockSubscriptionsRetrieve = vi.fn();
const mockSubscriptionsUpdate = vi.fn();
const mockCheckoutSessionsList = vi.fn();
const mockCheckoutSessionsCreate = vi.fn();
const mockCheckoutSessionsExpire = vi.fn();
const mockCheckoutSessionsRetrieve = vi.fn();
const mockBillingPortalCreate = vi.fn();

const mockStripe = {
  webhooks: { constructEvent: mockConstructEvent },
  customers: {
    retrieve: mockCustomersRetrieve,
    list: mockCustomersList,
    create: mockCustomersCreate,
  },
  subscriptions: {
    list: mockSubscriptionsList,
    retrieve: mockSubscriptionsRetrieve,
    update: mockSubscriptionsUpdate,
  },
  checkout: {
    sessions: {
      list: mockCheckoutSessionsList,
      create: mockCheckoutSessionsCreate,
      expire: mockCheckoutSessionsExpire,
      retrieve: mockCheckoutSessionsRetrieve,
    },
  },
  billingPortal: {
    sessions: {
      create: mockBillingPortalCreate,
    },
  },
};

const mockGetUser = vi.fn();
const mockCreateClient = vi.fn();
const mockGetServiceClient = vi.fn();

vi.mock('@/lib/stripe', () => ({
  stripe: mockStripe,
  PLANS: {
    free: { name: 'Free', price: 0, priceId: null, annualPriceId: null },
    pro: {
      name: 'Pro',
      price: 15,
      annualPrice: 12,
      priceId: 'price_live_pro_mo',
      annualPriceId: 'price_live_pro_yr',
    },
    business: {
      name: 'Business',
      price: 49,
      annualPrice: 39,
      priceId: 'price_live_biz_mo',
      annualPriceId: 'price_live_biz_yr',
    },
  },
  isStripePriceConfigured: (id: string | null) =>
    Boolean(id && !id.startsWith('price_pro_') && !id.startsWith('price_business_')),
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: () => mockCreateClient(),
}));

vi.mock('@/lib/supabase/service', () => ({
  getServiceClient: () => mockGetServiceClient(),
}));

vi.mock('@/lib/rate-limit', () => ({
  createAsyncRateLimiter: () => vi.fn().mockResolvedValue(false),
  createRateLimiter: () => vi.fn().mockReturnValue(false),
}));

const originalEnv = process.env;

function createMockAdminClient(options?: {
  profile?: Record<string, unknown> | null;
  updateRows?: Array<{ id: string }>;
  updateError?: unknown;
}) {
  const updateCalls: Array<{ payload: Record<string, unknown>; column: string; value: unknown }> = [];

  const from = vi.fn().mockImplementation(() => ({
    select: vi.fn().mockReturnValue({
      eq: vi.fn().mockReturnValue({
        single: vi.fn().mockResolvedValue({ data: options?.profile ?? null, error: null }),
      }),
      ilike: vi.fn().mockReturnValue({
        limit: vi.fn().mockResolvedValue({ data: [], error: null }),
      }),
    }),
    update: vi.fn().mockImplementation((payload: Record<string, unknown>) => ({
      eq: vi.fn().mockImplementation((column: string, value: unknown) => {
        updateCalls.push({ payload, column, value });
        const result = {
          data: options?.updateRows ?? [{ id: 'user_1' }],
          error: options?.updateError ?? null,
        };
        return Object.assign(Promise.resolve(result), {
          select: vi.fn().mockResolvedValue(result),
        });
      }),
    })),
  }));

  return { client: { from }, updateCalls };
}

describe('Stripe API routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env = {
      ...originalEnv,
      STRIPE_WEBHOOK_SECRET: 'whsec_test_123',
      STRIPE_PRO_MONTHLY_PRICE_ID: 'price_live_pro_mo',
      STRIPE_PRO_ANNUAL_PRICE_ID: 'price_live_pro_yr',
      STRIPE_BUSINESS_MONTHLY_PRICE_ID: 'price_live_biz_mo',
      STRIPE_BUSINESS_ANNUAL_PRICE_ID: 'price_live_biz_yr',
    };
    mockCreateClient.mockResolvedValue({ auth: { getUser: mockGetUser } });
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  describe('POST /api/stripe/webhook', () => {
    it('returns 500 when service client is unavailable instead of silently succeeding under RLS', async () => {
      mockConstructEvent.mockReturnValue({
        type: 'checkout.session.completed',
        data: { object: {} },
      });
      mockGetServiceClient.mockReturnValue(null);

      const { POST } = await import('../webhook/route');
      const req = new NextRequest('https://hostfi.ai/api/stripe/webhook', {
        method: 'POST',
        headers: { 'stripe-signature': 't=1,v1=sig' },
        body: '{}',
      });

      const res = await POST(req);
      expect(res.status).toBe(500);
    });

    it('updates profile via service client using metadata.userId even if billing email differs', async () => {
      const { client, updateCalls } = createMockAdminClient({ updateRows: [{ id: 'user_1' }] });
      mockGetServiceClient.mockReturnValue(client);
      mockSubscriptionsRetrieve.mockResolvedValue({
        id: 'sub_live_1',
        customer: 'cus_live_1',
        status: 'active',
        cancel_at_period_end: false,
        metadata: { plan: 'pro', userId: 'user_1' },
        items: { data: [{ price: { id: 'price_live_pro_mo' } }] },
      });
      mockConstructEvent.mockReturnValue({
        type: 'checkout.session.completed',
        data: {
          object: {
            id: 'cs_live_1',
            mode: 'subscription',
            payment_status: 'paid',
            subscription: 'sub_live_1',
            customer: 'cus_live_1',
            customer_email: 'different-applepay@example.com',
            metadata: { plan: 'pro', userId: 'user_1' },
          },
        },
      });

      const { POST } = await import('../webhook/route');
      const req = new NextRequest('https://hostfi.ai/api/stripe/webhook', {
        method: 'POST',
        headers: { 'stripe-signature': 't=1,v1=sig' },
        body: '{}',
      });

      const res = await POST(req);
      expect(res.status).toBe(200);
      expect(mockCreateClient).not.toHaveBeenCalled();
      expect(updateCalls).toHaveLength(1);
      expect(updateCalls[0].column).toBe('id');
      expect(updateCalls[0].value).toBe('user_1');
      expect(updateCalls[0].payload).toMatchObject({
        plan: 'pro',
        stripe_customer_id: 'cus_live_1',
        stripe_subscription_id: 'sub_live_1',
        subscription_status: 'active',
      });
    });

    it('keeps customer on Pro when canceling a duplicate subscription while another active subscription remains', async () => {
      const { client, updateCalls } = createMockAdminClient({ updateRows: [{ id: 'user_1' }] });
      mockGetServiceClient.mockReturnValue(client);
      mockSubscriptionsList.mockResolvedValue({
        data: [
          {
            id: 'sub_duplicate',
            customer: 'cus_1',
            status: 'canceled',
            cancel_at_period_end: false,
            items: { data: [{ price: { id: 'price_live_pro_mo' } }] },
          },
          {
            id: 'sub_keep',
            customer: 'cus_1',
            status: 'active',
            cancel_at_period_end: false,
            items: { data: [{ price: { id: 'price_live_pro_mo' } }] },
          },
        ],
      });
      mockConstructEvent.mockReturnValue({
        type: 'customer.subscription.deleted',
        data: {
          object: {
            id: 'sub_duplicate',
            customer: 'cus_1',
            status: 'canceled',
            metadata: { userId: 'user_1' },
          },
        },
      });

      const { POST } = await import('../webhook/route');
      const req = new NextRequest('https://hostfi.ai/api/stripe/webhook', {
        method: 'POST',
        headers: { 'stripe-signature': 't=1,v1=sig' },
        body: '{}',
      });

      const res = await POST(req);
      expect(res.status).toBe(200);
      expect(updateCalls).toHaveLength(1);
      expect(updateCalls[0].payload).toMatchObject({
        plan: 'pro',
        subscription_status: 'active',
        stripe_subscription_id: 'sub_keep',
      });
    });
  });

  describe('POST /api/stripe/checkout', () => {
    it('rejects unauthenticated requests with 401 so anonymous paid checkouts cannot occur', async () => {
      mockGetUser.mockResolvedValue({ data: { user: null } });

      const { POST } = await import('../checkout/route');
      const req = new NextRequest('https://hostfi.ai/api/stripe/checkout', {
        method: 'POST',
        body: JSON.stringify({ plan: 'pro', billing: 'monthly' }),
      });

      const res = await POST(req);
      expect(res.status).toBe(401);
      expect(mockCheckoutSessionsCreate).not.toHaveBeenCalled();
    });

    it('blocks double charge and self-heals profile when user already has an active Pro subscription in Stripe', async () => {
      mockGetUser.mockResolvedValue({
        data: { user: { id: 'user_1', email: 'host@example.com' } },
      });
      const { client, updateCalls } = createMockAdminClient({
        profile: { plan: 'free', stripe_customer_id: null, stripe_subscription_id: null },
      });
      mockGetServiceClient.mockReturnValue(client);

      mockCustomersList.mockResolvedValue({
        data: [{ id: 'cus_existing', email: 'host@example.com' }],
      });
      mockSubscriptionsList.mockResolvedValue({
        data: [
          {
            id: 'sub_existing_pro',
            customer: 'cus_existing',
            status: 'active',
            cancel_at_period_end: false,
            created: 1700000000,
            metadata: { plan: 'pro' },
            items: { data: [{ price: { id: 'price_live_pro_mo' } }] },
          },
        ],
      });

      const { POST } = await import('../checkout/route');
      const req = new NextRequest('https://hostfi.ai/api/stripe/checkout', {
        method: 'POST',
        body: JSON.stringify({ plan: 'pro', billing: 'monthly' }),
      });

      const res = await POST(req);
      const json = await res.json();

      expect(res.status).toBe(200);
      expect(json.alreadySubscribed).toBe(true);
      expect(json.plan).toBe('pro');
      expect(mockCheckoutSessionsCreate).not.toHaveBeenCalled();
      expect(updateCalls[0].payload).toMatchObject({
        plan: 'pro',
        stripe_customer_id: 'cus_existing',
        stripe_subscription_id: 'sub_existing_pro',
        subscription_status: 'active',
      });
    });

    it('routes an active Pro customer upgrading to Business to Billing Portal instead of creating a second subscription', async () => {
      mockGetUser.mockResolvedValue({
        data: { user: { id: 'user_1', email: 'host@example.com' } },
      });
      const { client } = createMockAdminClient({
        profile: { plan: 'pro', stripe_customer_id: 'cus_existing', stripe_subscription_id: 'sub_pro' },
      });
      mockGetServiceClient.mockReturnValue(client);
      mockCustomersRetrieve.mockResolvedValue({ id: 'cus_existing' });
      mockCustomersList.mockResolvedValue({ data: [{ id: 'cus_existing' }] });
      mockSubscriptionsList.mockResolvedValue({
        data: [
          {
            id: 'sub_pro',
            customer: 'cus_existing',
            status: 'active',
            cancel_at_period_end: false,
            created: 1700000000,
            metadata: { plan: 'pro' },
            items: { data: [{ price: { id: 'price_live_pro_mo' } }] },
          },
        ],
      });
      mockBillingPortalCreate.mockResolvedValue({ url: 'https://billing.stripe.com/session/test' });

      const { POST } = await import('../checkout/route');
      const req = new NextRequest('https://hostfi.ai/api/stripe/checkout', {
        method: 'POST',
        body: JSON.stringify({ plan: 'business', billing: 'monthly' }),
      });

      const res = await POST(req);
      const json = await res.json();

      expect(res.status).toBe(200);
      expect(json).toEqual({ url: 'https://billing.stripe.com/session/test', isPortal: true });
      expect(mockCheckoutSessionsCreate).not.toHaveBeenCalled();
    });

    it('persists Stripe customer ID before checkout and reuses an existing open session for double-click protection', async () => {
      mockGetUser.mockResolvedValue({
        data: { user: { id: 'user_1', email: 'host@example.com' } },
      });
      const { client, updateCalls } = createMockAdminClient({
        profile: { plan: 'free', stripe_customer_id: null, stripe_subscription_id: null },
      });
      mockGetServiceClient.mockReturnValue(client);
      mockCustomersList.mockResolvedValue({ data: [] });
      mockCustomersCreate.mockResolvedValue({ id: 'cus_new_1' });
      mockCheckoutSessionsList.mockResolvedValue({
        data: [
          {
            id: 'cs_open_same',
            mode: 'subscription',
            metadata: { plan: 'pro', billing: 'monthly' },
            expires_at: Math.floor(Date.now() / 1000) + 1800,
            url: 'https://checkout.stripe.com/c/pay/cs_open_same',
          },
        ],
      });

      const { POST } = await import('../checkout/route');
      const req = new NextRequest('https://hostfi.ai/api/stripe/checkout', {
        method: 'POST',
        body: JSON.stringify({ plan: 'pro', billing: 'monthly' }),
      });

      const res = await POST(req);
      const json = await res.json();

      expect(res.status).toBe(200);
      expect(json.url).toBe('https://checkout.stripe.com/c/pay/cs_open_same');
      expect(updateCalls[0].payload).toMatchObject({ stripe_customer_id: 'cus_new_1' });
      expect(mockCheckoutSessionsCreate).not.toHaveBeenCalled();
    });
  });

  describe('POST /api/stripe/sync', () => {
    it('rejects a checkout session belonging to another user with 403', async () => {
      mockGetUser.mockResolvedValue({
        data: { user: { id: 'user_1', email: 'host@example.com' } },
      });
      const { client } = createMockAdminClient({
        profile: { plan: 'free', stripe_customer_id: null },
      });
      mockGetServiceClient.mockReturnValue(client);
      mockCheckoutSessionsRetrieve.mockResolvedValue({
        id: 'cs_other',
        status: 'complete',
        payment_status: 'paid',
        customer: 'cus_other',
        metadata: { userId: 'user_someone_else', plan: 'pro' },
      });

      const { POST } = await import('../sync/route');
      const req = new NextRequest('https://hostfi.ai/api/stripe/sync', {
        method: 'POST',
        body: JSON.stringify({ sessionId: 'cs_other' }),
      });

      const res = await POST(req);
      expect(res.status).toBe(403);
    });

    it('syncs a completed checkout session directly to profiles on return from Stripe', async () => {
      mockGetUser.mockResolvedValue({
        data: { user: { id: 'user_1', email: 'host@example.com' } },
      });
      const { client, updateCalls } = createMockAdminClient({
        profile: { plan: 'free', stripe_customer_id: null },
      });
      mockGetServiceClient.mockReturnValue(client);
      mockCheckoutSessionsRetrieve.mockResolvedValue({
        id: 'cs_paid_1',
        status: 'complete',
        payment_status: 'paid',
        customer: 'cus_paid_1',
        metadata: { userId: 'user_1', plan: 'pro' },
        subscription: {
          id: 'sub_paid_1',
          customer: 'cus_paid_1',
          status: 'active',
          cancel_at_period_end: false,
          metadata: { userId: 'user_1', plan: 'pro' },
          items: { data: [{ price: { id: 'price_live_pro_mo' } }] },
        },
      });

      const { POST } = await import('../sync/route');
      const req = new NextRequest('https://hostfi.ai/api/stripe/sync', {
        method: 'POST',
        body: JSON.stringify({ sessionId: 'cs_paid_1' }),
      });

      const res = await POST(req);
      const json = await res.json();

      expect(res.status).toBe(200);
      expect(json).toEqual({ trialEnd: null, billingInterval: null, synced: true, plan: 'pro', subscriptionStatus: 'active' });
      expect(updateCalls[0].payload).toMatchObject({
        plan: 'pro',
        stripe_customer_id: 'cus_paid_1',
        stripe_subscription_id: 'sub_paid_1',
        subscription_status: 'active',
      });
    });

    it('reports duplicateSubscriptionsFound when reconciling an account with two active subscriptions', async () => {
      mockGetUser.mockResolvedValue({
        data: { user: { id: 'user_1', email: 'host@example.com' } },
      });
      const { client } = createMockAdminClient({
        profile: { plan: 'free', stripe_customer_id: null },
      });
      mockGetServiceClient.mockReturnValue(client);
      mockCustomersList.mockResolvedValue({
        data: [{ id: 'cus_a' }, { id: 'cus_b' }],
      });
      mockSubscriptionsList
        .mockResolvedValueOnce({
          data: [
            {
              id: 'sub_a',
              customer: 'cus_a',
              status: 'active',
              cancel_at_period_end: false,
              created: 100,
              items: { data: [{ price: { id: 'price_live_pro_mo' } }] },
            },
          ],
        })
        .mockResolvedValueOnce({
          data: [
            {
              id: 'sub_b',
              customer: 'cus_b',
              status: 'active',
              cancel_at_period_end: false,
              created: 200,
              items: { data: [{ price: { id: 'price_live_pro_mo' } }] },
            },
          ],
        });

      const { POST } = await import('../sync/route');
      const req = new NextRequest('https://hostfi.ai/api/stripe/sync', {
        method: 'POST',
        body: JSON.stringify({}),
      });

      const res = await POST(req);
      const json = await res.json();

      expect(res.status).toBe(200);
      expect(json).toEqual({
        trialEnd: null,
        billingInterval: null,
        synced: true,
        plan: 'pro',
        subscriptionStatus: 'active',
        duplicateSubscriptionsFound: true,
      });
    });
  });
});
