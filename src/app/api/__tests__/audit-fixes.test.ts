import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const originalEnv = process.env;

describe('Audit fixes', () => {
  beforeEach(() => {
    vi.resetModules();
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    process.env = originalEnv;
    vi.restoreAllMocks();
  });

  describe('Vercel Cron endpoints', () => {
    it('exports GET on /api/integrations/pms-sync and enforces CRON_SECRET', async () => {
      process.env.CRON_SECRET = 'test-cron-secret';
      const { GET } = await import('../integrations/pms-sync/route');

      const unauthorized = await GET(new NextRequest('https://hostfi.ai/api/integrations/pms-sync'));
      expect(unauthorized.status).toBe(401);
    });

    it('fails closed on GET /api/email/cron when CRON_SECRET is missing', async () => {
      delete process.env.CRON_SECRET;
      const { GET } = await import('../email/cron/route');

      const res = await GET(new NextRequest('https://hostfi.ai/api/email/cron?type=tips'));
      expect(res.status).toBe(500);
    });
  });

  describe('Guesty per-user token passing', () => {
    it('uses the explicit user token in getListings and getReservations without server env credentials', async () => {
      delete process.env.GUESTY_CLIENT_ID;
      delete process.env.GUESTY_CLIENT_SECRET;

      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
        Promise.resolve(
          new Response(JSON.stringify({ results: [], count: 0 }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })
        )
      );

      const { getListings, getReservations } = await import('@/lib/integrations/guesty');
      await getListings(10, 0, 'user-specific-token-123');
      await getReservations({ limit: 10, skip: 0, token: 'user-specific-token-123' });

      expect(fetchSpy).toHaveBeenCalledTimes(2);
      expect(fetchSpy.mock.calls[0][1]?.headers).toMatchObject({
        Authorization: 'Bearer user-specific-token-123',
      });
      expect(fetchSpy.mock.calls[1][1]?.headers).toMatchObject({
        Authorization: 'Bearer user-specific-token-123',
      });
    });
  });

  describe('Auth error passthrough', () => {
    it('returns 401 instead of 500 from POST /api/parse-receipt when unauthenticated', async () => {
      vi.doMock('@/lib/auth', () => ({
        authenticateRequest: vi.fn().mockRejectedValue(
          NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
        ),
      }));

      const { POST } = await import('../parse-receipt/route');
      const req = new NextRequest('https://hostfi.ai/api/parse-receipt', {
        method: 'POST',
        body: JSON.stringify({ imageBase64: 'abc', mimeType: 'image/jpeg' }),
      });

      const res = await POST(req);
      expect(res.status).toBe(401);
    });
  });

  describe('Slack signature length mismatch hardening', () => {
    it('returns 401 instead of 500 RangeError on malformed signature length', async () => {
      process.env.SLACK_SIGNING_SECRET = 'test-signing-secret';
      const { POST } = await import('../integrations/slack/events/route');

      const now = String(Math.floor(Date.now() / 1000));
      const req = new NextRequest('https://hostfi.ai/api/integrations/slack/events', {
        method: 'POST',
        headers: {
          'x-slack-request-timestamp': now,
          'x-slack-signature': 'v0=short',
        },
        body: JSON.stringify({ type: 'event_callback', event: { type: 'message' } }),
      });

      const res = await POST(req);
      expect(res.status).toBe(401);
    });
  });
});
