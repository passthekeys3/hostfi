import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type Stripe from 'stripe';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  findCustomerAndLiveSubscription,
  mapSubscriptionToProfileState,
  pickBestActiveSubscription,
  resolvePlanFromPriceId,
  resolvePlanFromSubscription,
  updateProfileByIdentity,
} from '../stripe-sync';

const originalEnv = process.env;

function makeSubscription(overrides: Partial<Stripe.Subscription> = {}): Stripe.Subscription {
  return {
    id: 'sub_1',
    object: 'subscription',
    customer: 'cus_1',
    status: 'active',
    cancel_at_period_end: false,
    created: 1700000000,
    metadata: {},
    items: {
      object: 'list',
      data: [
        {
          id: 'si_1',
          price: { id: 'price_live_pro_mo' } as Stripe.Price,
        } as Stripe.SubscriptionItem,
      ],
      has_more: false,
      url: '',
    },
    ...overrides,
  } as Stripe.Subscription;
}

describe('stripe-sync helpers', () => {
  beforeEach(() => {
    process.env = {
      ...originalEnv,
      STRIPE_PRO_MONTHLY_PRICE_ID: 'price_live_pro_mo',
      STRIPE_PRO_ANNUAL_PRICE_ID: 'price_live_pro_yr',
      STRIPE_BUSINESS_MONTHLY_PRICE_ID: 'price_live_biz_mo',
      STRIPE_BUSINESS_ANNUAL_PRICE_ID: 'price_live_biz_yr',
    };
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  describe('resolvePlanFromPriceId & resolvePlanFromSubscription', () => {
    it('resolves pro and business plans from configured price IDs', () => {
      expect(resolvePlanFromPriceId('price_live_pro_mo')).toBe('pro');
      expect(resolvePlanFromPriceId('price_live_pro_yr')).toBe('pro');
      expect(resolvePlanFromPriceId('price_live_biz_mo')).toBe('business');
      expect(resolvePlanFromPriceId('price_live_biz_yr')).toBe('business');
      expect(resolvePlanFromPriceId('price_unknown')).toBeNull();
    });

    it('resolves the plan when an extra-property item is listed first', () => {
      const sub = makeSubscription({
        metadata: {},
        items: {
          object: 'list',
          data: [
            { id: 'si_extra', price: { id: 'price_extra_pro', lookup_key: 'hostfi_pro_extra_property_monthly' } as Stripe.Price } as Stripe.SubscriptionItem,
            { id: 'si_base', price: { id: 'price_live_biz_yr' } as Stripe.Price } as Stripe.SubscriptionItem,
          ],
          has_more: false,
          url: '',
        },
      });
      expect(resolvePlanFromSubscription(sub)).toBe('business');
    });

    it('falls back to metadata when only an extra-property item is present', () => {
      const sub = makeSubscription({
        metadata: { plan: 'pro' },
        items: {
          object: 'list',
          data: [{ id: 'si_extra', price: { id: 'price_extra_pro' } as Stripe.Price } as Stripe.SubscriptionItem],
          has_more: false,
          url: '',
        },
      });
      expect(resolvePlanFromSubscription(sub)).toBe('pro');
    });

    it('prefers subscription price ID over stale metadata (e.g. after Billing Portal plan switch)', () => {
      const sub = makeSubscription({
        metadata: { plan: 'pro' },
        items: {
          object: 'list',
          data: [{ id: 'si_1', price: { id: 'price_live_biz_mo' } as Stripe.Price } as Stripe.SubscriptionItem],
          has_more: false,
          url: '',
        },
      });
      expect(resolvePlanFromSubscription(sub)).toBe('business');
    });

    it('falls back to metadata when price ID is unrecognized', () => {
      const sub = makeSubscription({
        metadata: { plan: 'business' },
        items: {
          object: 'list',
          data: [{ id: 'si_1', price: { id: 'price_legacy' } as Stripe.Price } as Stripe.SubscriptionItem],
          has_more: false,
          url: '',
        },
      });
      expect(resolvePlanFromSubscription(sub)).toBe('business');
    });
  });

  describe('mapSubscriptionToProfileState', () => {
    it('maps active subscription to paid plan', () => {
      const state = mapSubscriptionToProfileState(makeSubscription({ status: 'active' }));
      expect(state).toEqual({
        plan: 'pro',
        subscriptionStatus: 'active',
        stripeSubscriptionId: 'sub_1',
        shouldUpdate: true,
      });
    });

    it('maps cancel_at_period_end active subscription as canceling while keeping plan', () => {
      const state = mapSubscriptionToProfileState(
        makeSubscription({ status: 'active', cancel_at_period_end: true })
      );
      expect(state).toEqual({
        plan: 'pro',
        subscriptionStatus: 'canceled',
        stripeSubscriptionId: 'sub_1',
        shouldUpdate: true,
      });
    });

    it('does NOT grant paid plan for incomplete subscriptions', () => {
      const state = mapSubscriptionToProfileState(makeSubscription({ status: 'incomplete' }));
      expect(state.shouldUpdate).toBe(false);
    });

    it('downgrades canceled, unpaid, and incomplete_expired subscriptions to free', () => {
      for (const status of ['canceled', 'unpaid', 'incomplete_expired'] as const) {
        const state = mapSubscriptionToProfileState(makeSubscription({ status }));
        expect(state).toEqual({
          plan: 'free',
          subscriptionStatus: 'canceled',
          stripeSubscriptionId: null,
          shouldUpdate: true,
        });
      }
    });
  });

  describe('pickBestActiveSubscription', () => {
    it('prefers active over trialing/past_due and higher tier over lower tier', () => {
      const pastDueBiz = makeSubscription({
        id: 'sub_past_due',
        status: 'past_due',
        items: {
          object: 'list',
          data: [{ id: 'si_1', price: { id: 'price_live_biz_mo' } as Stripe.Price } as Stripe.SubscriptionItem],
          has_more: false,
          url: '',
        },
      });
      const activePro = makeSubscription({ id: 'sub_active_pro', status: 'active', created: 100 });
      const activeBiz = makeSubscription({
        id: 'sub_active_biz',
        status: 'active',
        created: 50,
        items: {
          object: 'list',
          data: [{ id: 'si_1', price: { id: 'price_live_biz_mo' } as Stripe.Price } as Stripe.SubscriptionItem],
          has_more: false,
          url: '',
        },
      });

      expect(pickBestActiveSubscription([pastDueBiz, activePro, activeBiz])?.id).toBe('sub_active_biz');
      expect(pickBestActiveSubscription([pastDueBiz, activePro, activeBiz], 'sub_active_biz')?.id).toBe('sub_active_pro');
    });
  });

  describe('updateProfileByIdentity', () => {
    it('updates by userId first when present', async () => {
      const select = vi.fn().mockResolvedValue({ data: [{ id: 'user_123' }], error: null });
      const eq = vi.fn().mockReturnValue({ select });
      const update = vi.fn().mockReturnValue({ eq });
      const from = vi.fn().mockReturnValue({ update });
      const supabase = { from } as unknown as SupabaseClient;

      const result = await updateProfileByIdentity(
        supabase,
        { userId: 'user_123', email: 'other@example.com' },
        { plan: 'pro' }
      );

      expect(result).toEqual({ updated: true, userId: 'user_123', error: null });
      expect(eq).toHaveBeenCalledWith('id', 'user_123');
    });

    it('matches email case-insensitively without allowing SQL underscore wildcard overmatches', async () => {
      const updateSelect = vi.fn().mockResolvedValue({ data: [{ id: 'user_real' }], error: null });
      const updateEq = vi.fn().mockReturnValue({ select: updateSelect });
      const update = vi.fn().mockReturnValue({ eq: updateEq });

      const limit = vi.fn().mockResolvedValue({
        data: [
          { id: 'user_wrong', email: 'aXb@example.com' },
          { id: 'user_real', email: 'A_B@Example.com' },
        ],
        error: null,
      });
      const ilike = vi.fn().mockReturnValue({ limit });
      const select = vi.fn().mockReturnValue({ ilike });
      const from = vi.fn().mockReturnValue({ select, update });
      const supabase = { from } as unknown as SupabaseClient;

      const result = await updateProfileByIdentity(
        supabase,
        { email: 'a_b@example.com' },
        { plan: 'pro' }
      );

      expect(result).toEqual({ updated: true, userId: 'user_real', error: null });
      expect(updateEq).toHaveBeenCalledWith('id', 'user_real');
    });
  });

  describe('findCustomerAndLiveSubscription', () => {
    it('detects duplicate Stripe customers and active subscriptions under the same email', async () => {
      const sub1 = makeSubscription({ id: 'sub_dup_1', customer: 'cus_1', created: 100 });
      const sub2 = makeSubscription({ id: 'sub_dup_2', customer: 'cus_2', created: 200 });

      const stripeMock = {
        customers: {
          retrieve: vi.fn(),
          list: vi.fn().mockResolvedValue({
            data: [{ id: 'cus_1' }, { id: 'cus_2' }],
          }),
        },
        subscriptions: {
          list: vi
            .fn()
            .mockResolvedValueOnce({ data: [sub1] })
            .mockResolvedValueOnce({ data: [sub2] }),
        },
      } as unknown as Stripe;

      const result = await findCustomerAndLiveSubscription(stripeMock, {
        existingCustomerId: null,
        email: 'host@example.com',
      });

      expect(result.liveSubscriptionCount).toBe(2);
      expect(result.liveSubscription?.id).toBe('sub_dup_2');
      expect(result.customerId).toBe('cus_2');
    });
  });
});
