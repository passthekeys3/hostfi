import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

interface Config {
  plan?: string;
  rows?: Array<{ tax_year: number; convention: string }>;
  listError?: boolean;
  upsertError?: boolean;
}

let config: Config = {};
let calls: Array<{ table: string; op: string; payload?: unknown; options?: unknown }> = [];

function fakeClient() {
  return {
    from(table: string) {
      const q: Record<string, unknown> = { op: 'select' };
      const result = () => {
        if (table === 'profiles') return { data: { plan: config.plan ?? 'pro' }, error: null };
        if (table === 'depreciation_conventions') {
          if (q.op === 'upsert') {
            return config.upsertError ? { data: null, error: { code: 'x' } } : { data: q.payload, error: null };
          }
          return config.listError ? { data: null, error: { code: 'x' } } : { data: config.rows ?? [], error: null };
        }
        return { data: [], error: null };
      };
      const chain = () => q;
      q.select = chain;
      q.eq = chain;
      q.order = chain;
      q.upsert = (payload: unknown, options: unknown) => {
        q.op = 'upsert';
        q.payload = payload;
        calls.push({ table, op: 'upsert', payload, options });
        return q;
      };
      q.single = () => Promise.resolve(result());
      q.maybeSingle = () => Promise.resolve(result());
      q.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(result()).then(res, rej);
      return q;
    },
  };
}

let authFails = false;
vi.mock('@/lib/auth', () => ({
  authenticateRequest: async () => {
    if (authFails) throw NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    return { authenticated: true, userId: 'user-1' };
  },
}));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => fakeClient() }));

const put = (body: unknown) =>
  new NextRequest('https://hostfi.ai/api/depreciation/conventions', {
    method: 'PUT',
    body: typeof body === 'string' ? body : JSON.stringify(body),
    headers: { 'Content-Type': 'application/json' },
  });

describe('/api/depreciation/conventions', () => {
  beforeEach(() => {
    config = {};
    calls = [];
    authFails = false;
  });

  it('requires sign-in', async () => {
    authFails = true;
    const { GET, PUT } = await import('../depreciation/conventions/route');
    expect((await GET()).status).toBe(401);
    expect((await PUT(put({ tax_year: 2025, convention: 'mid_quarter' }))).status).toBe(401);
  });

  it('is plan-gated like the tax page', async () => {
    config.plan = 'free';
    const { GET, PUT } = await import('../depreciation/conventions/route');
    expect((await GET()).status).toBe(403);
    expect((await PUT(put({ tax_year: 2025, convention: 'mid_quarter' }))).status).toBe(403);
    expect(calls).toEqual([]);
  });

  it('lists the user\'s elections', async () => {
    config.rows = [{ tax_year: 2025, convention: 'mid_quarter' }];
    const { GET } = await import('../depreciation/conventions/route');
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ conventions: config.rows });
  });

  it('sets a convention for the signed-in user, ignoring a user_id in the body', async () => {
    const { PUT } = await import('../depreciation/conventions/route');
    const res = await PUT(put({ tax_year: 2025, convention: 'mid_quarter', user_id: 'attacker' }));
    expect(res.status).toBe(200);
    const call = calls.find(c => c.op === 'upsert');
    expect(call?.payload).toEqual({ tax_year: 2025, convention: 'mid_quarter', user_id: 'user-1' });
    expect(call?.options).toEqual({ onConflict: 'user_id,tax_year' });
  });

  it('can switch a year back to half-year', async () => {
    const { PUT } = await import('../depreciation/conventions/route');
    expect((await PUT(put({ tax_year: 2025, convention: 'half_year' }))).status).toBe(200);
  });

  it('validates the year and the convention', async () => {
    const { PUT } = await import('../depreciation/conventions/route');
    for (const body of [
      { tax_year: 2025, convention: 'quarterly' },
      { tax_year: 2025 },
      { tax_year: '2025', convention: 'mid_quarter' },
      { tax_year: 2025.5, convention: 'mid_quarter' },
      { tax_year: 1800, convention: 'mid_quarter' },
      { tax_year: 2200, convention: 'mid_quarter' },
      { convention: 'mid_quarter' },
    ]) {
      expect((await PUT(put(body))).status).toBe(400);
    }
    expect((await PUT(put('not json'))).status).toBe(400);
    expect((await PUT(put('null'))).status).toBe(400);
    expect(calls.some(c => c.op === 'upsert')).toBe(false);
  });

  it('reports a failed save', async () => {
    config.upsertError = true;
    const { PUT } = await import('../depreciation/conventions/route');
    expect((await PUT(put({ tax_year: 2025, convention: 'mid_quarter' }))).status).toBe(500);
  });

  it('GET /api/depreciation includes the elections, and still loads if they cannot be read', async () => {
    config.rows = [{ tax_year: 2025, convention: 'mid_quarter' }];
    const { GET } = await import('../depreciation/route');
    expect(await (await GET()).json()).toMatchObject({ conventions: config.rows });
    config.listError = true;
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ assets: [], conventions: [] });
  });
});
