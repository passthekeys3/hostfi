import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

interface Config {
  plan?: string;
  authEmail?: string | undefined;
  profileEmail?: string | null;
}

let config: Config = {};
let filters: Array<{ table: string; column: string; value: unknown }> = [];
let sent: Array<Record<string, unknown>> = [];
let sendResult = true;
let limited = false;
let rateKeys: string[] = [];
let authFails = false;

const DATA: Record<string, unknown[]> = {
  properties: [{ id: 'p1', name: 'Beach <House>' }],
  revenue: [{ property_id: 'p1', amount: 1000, payout_amount: 900, check_in: '2026-11-05', date: '2026-11-05' }],
  expenses: [{ property_id: 'p1', amount: 100, category: 'cleaning', date: '2026-11-06' }],
};

function fakeClient() {
  return {
    from(table: string) {
      const self: Record<string, unknown> = {};
      const chain = () => self;
      self.select = chain;
      self.eq = (column: string, value: unknown) => { filters.push({ table, column, value }); return self; };
      self.gte = chain;
      self.lte = chain;
      self.or = chain;
      self.single = () =>
        Promise.resolve({
          data: { plan: config.plan ?? 'pro', full_name: 'Sam Host', email: config.profileEmail ?? 'profile@example.com' },
          error: null,
        });
      self.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) =>
        Promise.resolve({ data: DATA[table] ?? [], error: null }).then(res, rej);
      return self;
    },
  };
}

vi.mock('@/lib/auth', () => ({
  authenticateRequest: async () => {
    if (authFails) throw NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    return { authenticated: true, userId: 'user-1', email: 'me@example.com', ...(('authEmail' in config) ? { email: config.authEmail } : {}) };
  },
}));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => fakeClient() }));
vi.mock('@/lib/email', () => ({
  sendEmail: async (options: Record<string, unknown>) => { sent.push(options); return sendResult; },
}));
vi.mock('@/lib/rate-limit', () => ({
  createAsyncRateLimiter: () => async (key: string) => { rateKeys.push(key); return limited; },
}));

const post = (body: unknown) =>
  new NextRequest('https://hostfi.ai/api/email/report', {
    method: 'POST',
    body: typeof body === 'string' ? body : JSON.stringify(body),
    headers: { 'Content-Type': 'application/json' },
  });

describe('POST /api/email/report', () => {
  beforeEach(() => {
    config = {};
    filters = [];
    sent = [];
    sendResult = true;
    limited = false;
    rateKeys = [];
    authFails = false;
  });

  it('requires sign-in', async () => {
    authFails = true;
    const { POST } = await import('../email/report/route');
    expect((await POST(post({ month: '2026-11' }))).status).toBe(401);
    expect(sent).toEqual([]);
  });

  it('validates the body', async () => {
    const { POST } = await import('../email/report/route');
    expect((await POST(post('not json'))).status).toBe(400);
    expect((await POST(post({}))).status).toBe(400);
    expect((await POST(post({ month: '2026-13' }))).status).toBe(400);
    expect((await POST(post({ type: 'annual', month: '2026-11' }))).status).toBe(400);
    expect(sent).toEqual([]);
  });

  it('is gated to the same plan as the Reports page and does not use up the rate limit', async () => {
    config.plan = 'free';
    const { POST } = await import('../email/report/route');
    expect((await POST(post({ month: '2026-11' }))).status).toBe(403);
    expect(sent).toEqual([]);
    expect(rateKeys).toEqual([]);
  });

  it('rate limits per user at 5 an hour', async () => {
    limited = true;
    const { POST } = await import('../email/report/route');
    const res = await POST(post({ month: '2026-11' }));
    expect(res.status).toBe(429);
    expect(rateKeys).toEqual(['user-1']);
    expect(sent).toEqual([]);
  });

  it('sends only to the signed-in account email, ignoring any recipient in the body', async () => {
    const { POST } = await import('../email/report/route');
    const res = await POST(post({ month: '2026-11', to: 'attacker@example.com', email: 'attacker@example.com', user_id: 'user-2' }));
    expect(res.status).toBe(200);
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe('me@example.com');
    expect(filters.every(f => f.column !== 'user_id' || f.value === 'user-1')).toBe(true);
    expect(filters.some(f => f.value === 'user-2')).toBe(false);
  });

  it('recomputes from the database, escapes user text, and attaches the CSV', async () => {
    const { POST } = await import('../email/report/route');
    await POST(post({ month: '2026-11', totals: { profit: 999999 } }));
    const html = sent[0].html as string;
    expect(html).toContain('Beach &lt;House&gt;');
    expect(html).not.toContain('Beach <House>');
    expect(html).toContain('$800.00'); // profit: 900 net - 100 expenses
    expect(html).not.toContain('999,999');
    expect(sent[0].subject).toBe('November 2026 P&L: $800.00 profit');
    const [attachment] = sent[0].attachments as Array<{ name: string; content: string; contentType: string }>;
    expect(attachment.name).toBe('hostfi-pnl-2026-11.csv');
    expect(attachment.contentType).toBe('text/csv');
    expect(attachment.content).toContain('"Beach <House>"');
  });

  it('returns an error when the email provider fails', async () => {
    sendResult = false;
    const { POST } = await import('../email/report/route');
    expect((await POST(post({ month: '2026-11' }))).status).toBe(502);
  });

  it('falls back to the profile email only if the auth user has none', async () => {
    config.authEmail = undefined;
    const { POST } = await import('../email/report/route');
    await POST(post({ month: '2026-11' }));
    expect(sent[0].to).toBe('profile@example.com');
  });
});
