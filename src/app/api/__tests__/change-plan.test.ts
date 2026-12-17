import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const h = vi.hoisted(() => ({
  change: vi.fn(),
  auth: vi.fn(),
  limited: vi.fn(),
}));

vi.mock('@/lib/stripe', () => ({ stripe: {} }));
vi.mock('@/lib/plan-change', () => ({ changeSubscriptionPlan: h.change }));
vi.mock('@/lib/auth', () => ({ authenticateRequest: h.auth }));
vi.mock('@/lib/supabase/service', () => ({ getServiceClient: () => ({}) }));
vi.mock('@/lib/rate-limit', () => ({ createAsyncRateLimiter: () => h.limited }));

import { POST } from '../stripe/change-plan/route';

function req(body: unknown) {
  return new NextRequest('https://hostfi.ai/api/stripe/change-plan', {
    method: 'POST',
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  h.limited.mockResolvedValue(false);
  h.auth.mockResolvedValue({ authenticated: true, userId: 'u1', email: 'a@b.co' });
});

describe('POST /api/stripe/change-plan', () => {
  it('rate limits', async () => {
    h.limited.mockResolvedValue(true);
    const res = await POST(req({ plan: 'pro', billing: 'monthly' }));
    expect(res.status).toBe(429);
    expect(h.change).not.toHaveBeenCalled();
  });

  it('returns the auth error when signed out', async () => {
    h.auth.mockRejectedValue(NextResponse.json({ error: 'Unauthorized' }, { status: 401 }));
    const res = await POST(req({ plan: 'pro', billing: 'monthly' }));
    expect(res.status).toBe(401);
    expect(h.change).not.toHaveBeenCalled();
  });

  it('validates plan and billing', async () => {
    expect((await POST(req({ plan: 'free', billing: 'monthly' }))).status).toBe(400);
    expect((await POST(req({ plan: 'pro', billing: 'weekly' }))).status).toBe(400);
    expect((await POST(req('not json'))).status).toBe(400);
    expect(h.change).not.toHaveBeenCalled();
  });

  it('returns the plan state on success', async () => {
    h.change.mockResolvedValue({ ok: true, plan: 'business', billing: 'annual', subscriptionStatus: 'active' });
    const res = await POST(req({ plan: 'business', billing: 'annual' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ plan: 'business', billing: 'annual', subscriptionStatus: 'active' });
    expect(h.change).toHaveBeenCalledWith(expect.anything(), expect.anything(), 'u1', { plan: 'business', billing: 'annual' });
  });

  it('returns { unchanged: true } when nothing changes', async () => {
    h.change.mockResolvedValue({ ok: true, unchanged: true });
    const res = await POST(req({ plan: 'pro', billing: 'monthly' }));
    expect(await res.json()).toEqual({ unchanged: true });
  });

  it('passes through 400 (no live subscription) and 409 (card needed)', async () => {
    h.change.mockResolvedValueOnce({ ok: false, status: 400, error: 'no sub' });
    const r1 = await POST(req({ plan: 'business', billing: 'monthly' }));
    expect(r1.status).toBe(400);
    h.change.mockResolvedValueOnce({ ok: false, status: 409, error: 'Add a card' });
    const r2 = await POST(req({ plan: 'business', billing: 'monthly' }));
    expect(r2.status).toBe(409);
    expect((await r2.json()).error).toBe('Add a card');
  });

  it('returns 500 when Stripe throws', async () => {
    h.change.mockRejectedValue(new Error('boom'));
    const res = await POST(req({ plan: 'pro', billing: 'annual' }));
    expect(res.status).toBe(500);
  });
});
