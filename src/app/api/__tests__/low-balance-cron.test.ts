import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';

const sendLowBalanceAlerts = vi.fn();
vi.mock('@/lib/low-balance', () => ({ sendLowBalanceAlerts: (...a: unknown[]) => sendLowBalanceAlerts(...a) }));
let plaidConfigured = true;
vi.mock('@/lib/integrations/plaid', () => ({ isPlaidConfigured: () => plaidConfigured }));
let serviceClient: object | null = {};
vi.mock('@/lib/supabase/service', () => ({ getServiceClient: () => serviceClient }));

const req = (headers: Record<string, string> = {}, method = 'GET') =>
  new NextRequest('https://hostfi.ai/api/alerts/low-balance/cron', { method, headers });

describe('/api/alerts/low-balance/cron', () => {
  const original = process.env.CRON_SECRET;
  beforeEach(() => {
    process.env.CRON_SECRET = 'test-cron-secret';
    serviceClient = {};
    plaidConfigured = true;
    sendLowBalanceAlerts.mockReset();
    sendLowBalanceAlerts.mockResolvedValue({ sent: 2, rearmed: 1, skipped: 0, failed: 0 });
  });
  afterEach(() => {
    if (original === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = original;
  });

  it('fails closed when CRON_SECRET is not set', async () => {
    delete process.env.CRON_SECRET;
    const { GET } = await import('../alerts/low-balance/cron/route');
    expect((await GET(req({ authorization: 'Bearer undefined' }))).status).toBe(500);
    expect(sendLowBalanceAlerts).not.toHaveBeenCalled();
  });

  it('rejects a missing or wrong secret', async () => {
    const { GET, POST } = await import('../alerts/low-balance/cron/route');
    expect((await GET(req())).status).toBe(401);
    expect((await GET(req({ authorization: 'Bearer wrong' }))).status).toBe(401);
    expect((await POST(req({ authorization: 'test-cron-secret' }, 'POST'))).status).toBe(401);
    expect(sendLowBalanceAlerts).not.toHaveBeenCalled();
  });

  it('runs the alerts for an authorized call', async () => {
    const { GET, POST } = await import('../alerts/low-balance/cron/route');
    const res = await GET(req({ authorization: 'Bearer test-cron-secret' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, sent: 2, rearmed: 1, skipped: 0, failed: 0 });
    expect(sendLowBalanceAlerts).toHaveBeenCalledWith(serviceClient, expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/));
    expect((await POST(req({ authorization: 'Bearer test-cron-secret' }, 'POST'))).status).toBe(200);
  });

  it('does nothing when Plaid is not configured', async () => {
    plaidConfigured = false;
    const { GET } = await import('../alerts/low-balance/cron/route');
    const res = await GET(req({ authorization: 'Bearer test-cron-secret' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, skipped: 'Plaid not configured' });
    expect(sendLowBalanceAlerts).not.toHaveBeenCalled();
  });

  it('reports a server error when the database is not configured or the job throws', async () => {
    const { GET } = await import('../alerts/low-balance/cron/route');
    serviceClient = null;
    expect((await GET(req({ authorization: 'Bearer test-cron-secret' }))).status).toBe(500);
    serviceClient = {};
    sendLowBalanceAlerts.mockRejectedValue(new Error('db down'));
    expect((await GET(req({ authorization: 'Bearer test-cron-secret' }))).status).toBe(500);
  });
});
