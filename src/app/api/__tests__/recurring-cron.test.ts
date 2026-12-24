import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';

const addRecurringExpenses = vi.fn();
vi.mock('@/lib/recurring-job', () => ({ addRecurringExpenses: (...a: unknown[]) => addRecurringExpenses(...a) }));
let serviceClient: object | null = {};
vi.mock('@/lib/supabase/service', () => ({ getServiceClient: () => serviceClient }));

const req = (headers: Record<string, string> = {}, method = 'GET') =>
  new NextRequest('https://hostfi.ai/api/expenses/recurring/cron', { method, headers });

describe('/api/expenses/recurring/cron', () => {
  const original = process.env.CRON_SECRET;
  beforeEach(() => {
    process.env.CRON_SECRET = 'test-cron-secret';
    serviceClient = {};
    addRecurringExpenses.mockReset();
    addRecurringExpenses.mockResolvedValue({ added: 2, linked: 1, failed: 0 });
  });
  afterEach(() => {
    if (original === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = original;
  });

  it('fails closed when CRON_SECRET is not set', async () => {
    delete process.env.CRON_SECRET;
    const { GET } = await import('../expenses/recurring/cron/route');
    expect((await GET(req({ authorization: 'Bearer undefined' }))).status).toBe(500);
    expect(addRecurringExpenses).not.toHaveBeenCalled();
  });

  it('rejects a missing or wrong secret', async () => {
    const { GET, POST } = await import('../expenses/recurring/cron/route');
    expect((await GET(req())).status).toBe(401);
    expect((await GET(req({ authorization: 'Bearer wrong' }))).status).toBe(401);
    expect((await POST(req({ authorization: 'test-cron-secret' }, 'POST'))).status).toBe(401);
    expect(addRecurringExpenses).not.toHaveBeenCalled();
  });

  it('runs the job for an authorized call', async () => {
    const { GET, POST } = await import('../expenses/recurring/cron/route');
    const res = await GET(req({ authorization: 'Bearer test-cron-secret' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, added: 2, linked: 1, failed: 0 });
    expect(addRecurringExpenses).toHaveBeenCalledWith(serviceClient, expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/));
    expect((await POST(req({ authorization: 'Bearer test-cron-secret' }, 'POST'))).status).toBe(200);
  });

  it('reports a server error when the database is not configured or the job throws', async () => {
    const { GET } = await import('../expenses/recurring/cron/route');
    serviceClient = null;
    expect((await GET(req({ authorization: 'Bearer test-cron-secret' }))).status).toBe(500);
    serviceClient = {};
    addRecurringExpenses.mockRejectedValue(new Error('db down'));
    expect((await GET(req({ authorization: 'Bearer test-cron-secret' }))).status).toBe(500);
  });
});
