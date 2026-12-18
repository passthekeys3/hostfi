import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => ({
  plan: 'pro' as string,
  tables: {} as Record<string, Record<string, unknown>[]>,
  rateLimited: false,
  authed: true,
  calls: [] as { table: string; op: string }[],
}));

vi.mock('@/lib/rate-limit', () => ({
  createAsyncRateLimiter: () => async () => h.rateLimited,
  createRateLimiter: () => () => false,
}));

function fakeSupabase() {
  return {
    from(table: string) {
      let from = 0;
      let single = false;
      const chain: Record<string, unknown> = {};
      for (const m of ['select', 'order', 'eq', 'gte', 'lte', 'ilike', 'limit']) chain[m] = () => chain;
      chain.range = (f: number) => { from = f; return chain; };
      chain.maybeSingle = () => { single = true; return chain; };
      for (const m of ['insert', 'update', 'delete', 'upsert']) chain[m] = () => { h.calls.push({ table, op: m }); return chain; };
      chain.then = (res: (v: unknown) => unknown) => {
        const rows = table === 'profiles' ? [{ plan: h.plan }] : (h.tables[table] ?? []);
        const data = single ? (rows[0] ?? null) : from === 0 ? rows : [];
        return Promise.resolve({ data, count: rows.length, error: null }).then(res);
      };
      return chain;
    },
  };
}

vi.mock('@/lib/mcp/auth', async () => {
  const real = await vi.importActual<typeof import('@/lib/mcp/auth')>('@/lib/mcp/auth');
  return {
    ...real,
    authenticateMcp: async () =>
      h.authed
        ? { userId: 'u1', email: 'x@example.com', clientId: 'app-1', supabase: fakeSupabase() }
        : { response: real.unauthorized('nope') },
  };
});

import { POST, GET, DELETE } from '@/app/api/mcp/route';
import { bearerToken, clientIdFromToken, resourceMetadataUrl } from '@/lib/mcp/auth';
import { GET as metadataGET } from '@/app/.well-known/oauth-protected-resource/api/mcp/route';

function rpc(method: string, params: unknown = {}, id: number | null = 1) {
  return new Request('http://localhost:3000/api/mcp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: 'Bearer t' },
    body: JSON.stringify({ jsonrpc: '2.0', method, params, ...(id == null ? {} : { id }) }),
  });
}

const INIT = { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } };

beforeEach(() => {
  h.plan = 'pro';
  h.rateLimited = false;
  h.authed = true;
  h.calls = [];
  h.tables = {
    properties: [
      { id: '11111111-1111-4111-8111-111111111111', name: 'Beach House', status: null, city: 'Miami', state: 'FL', property_type: 'str' },
      { id: '22222222-2222-4222-8222-222222222222', name: 'Cabin', status: 'inactive', city: 'Asheville', state: 'NC', property_type: 'str' },
    ],
    revenue: [
      { property_id: '11111111-1111-4111-8111-111111111111', amount: 1000, payout_amount: 900, date: '2026-03-02', check_in: '2026-03-02' },
      { property_id: '11111111-1111-4111-8111-111111111111', amount: 500, payout_amount: 450, date: '2025-03-02', check_in: '2025-03-02' },
    ],
    expenses: [
      { property_id: '11111111-1111-4111-8111-111111111111', amount: 200, date: '2026-03-10', category: 'repairs' },
      { property_id: '11111111-1111-4111-8111-111111111111', amount: 50, date: '2025-03-10', category: 'repairs' },
    ],
  };
});

async function call(method: string, params?: unknown) {
  const res = await POST(rpc(method, params));
  return { res, body: res.status === 200 ? await res.json() : await res.text() };
}

describe('MCP endpoint', () => {
  it('answers initialize', async () => {
    const { res, body } = await call('initialize', INIT);
    expect(res.status).toBe(200);
    expect(body.result.serverInfo.name).toBe('hostfi');
    expect(body.result.instructions).toContain('Read-only');
  });

  it('lists only read-only tools', async () => {
    const { body } = await call('tools/list');
    const tools = body.result.tools as { name: string; annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean } }[];
    expect(tools.map(t => t.name).sort()).toEqual(['get_1099_vendors', 'get_account_summary', 'get_pnl', 'get_tax_summary', 'list_expenses', 'list_properties', 'list_revenue']);
    for (const t of tools) {
      expect(t.annotations?.readOnlyHint).toBe(true);
      expect(t.annotations?.destructiveHint).toBe(false);
      expect(t.name).not.toMatch(/^(add|create|update|delete|set|remove)_/);
    }
  });

  it('list_properties treats a missing status as active', async () => {
    const { body } = await call('tools/call', { name: 'list_properties', arguments: {} });
    const data = JSON.parse(body.result.content[0].text);
    expect(data.properties.map((p: { name: string; status: string }) => [p.name, p.status])).toEqual([['Beach House', 'active'], ['Cabin', 'inactive']]);
  });

  it('get_pnl computes a year from the dashboard rules', async () => {
    const { body } = await call('tools/call', { name: 'get_pnl', arguments: { year: 2026 } });
    const data = JSON.parse(body.result.content[0].text);
    expect(data.period).toBe('2026');
    const beach = data.properties.find((p: { name: string }) => p.name === 'Beach House');
    expect(beach).toMatchObject({ bookings: 1, gross: 1000, net_payout: 900, platform_fees: 100, expenses: 200, profit: 700 });
    expect(data.totals.profit).toBe(700);
  });

  it('rejects a month without a year', async () => {
    const { body } = await call('tools/call', { name: 'get_pnl', arguments: { month: 3 } });
    expect(body.result.isError).toBe(true);
  });

  it('rejects a property id that is not a uuid', async () => {
    const { body } = await call('tools/call', { name: 'list_expenses', arguments: { property_id: "x' or true" } });
    expect(body.error ?? body.result?.isError).toBeTruthy();
  });

  it('get_account_summary reports plan and property counts', async () => {
    const { body } = await call('tools/call', { name: 'get_account_summary', arguments: {} });
    const data = JSON.parse(body.result.content[0].text);
    expect(data.plan).toBe('pro');
    expect(data.properties).toMatchObject({ total: 2, active: 1, inactive: 1 });
  });

  it('get_tax_summary and get_1099_vendors return results, not errors', async () => {
    const tax = await call('tools/call', { name: 'get_tax_summary', arguments: { year: 2026 } });
    expect(tax.body.result.isError).toBeFalsy();
    const taxData = JSON.parse(tax.body.result.content[0].text);
    expect(taxData.tax_year).toBe(2026);
    expect(taxData.disclaimer).toContain('CPA');
    const rents = taxData.properties.find((p: { name: string }) => p.name === 'Beach House')?.lines.find((l: { line: number }) => l.line === 3);
    expect(rents?.amount).toBe(900);
    const vendors = await call('tools/call', { name: 'get_1099_vendors', arguments: { year: 2026 } });
    expect(vendors.body.result.isError).toBeFalsy();
    expect(JSON.parse(vendors.body.result.content[0].text).tax_year).toBe(2026);
  });

  it('never writes', async () => {
    for (const name of ['list_properties', 'get_pnl', 'list_expenses', 'list_revenue', 'get_tax_summary', 'get_1099_vendors', 'get_account_summary']) {
      await call('tools/call', { name, arguments: name === 'get_tax_summary' || name === 'get_1099_vendors' ? { year: 2026 } : {} });
    }
    expect(h.calls).toEqual([]);
  });

  it('asks free accounts to upgrade', async () => {
    h.plan = 'free';
    const res = await POST(rpc('tools/list'));
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe('upgrade_required');
  });

  it('rate limits', async () => {
    h.rateLimited = true;
    const res = await POST(rpc('tools/list'));
    expect(res.status).toBe(429);
    expect(res.headers.get('retry-after')).toBe('60');
  });

  it('answers 401 with where to sign in when there is no valid token', async () => {
    h.authed = false;
    const res = await POST(rpc('tools/list'));
    expect(res.status).toBe(401);
    expect(res.headers.get('www-authenticate')).toContain(resourceMetadataUrl());
  });

  it('has no event stream or session to end', async () => {
    expect((await GET()).status).toBe(405);
    expect((await DELETE()).status).toBe(405);
  });
});

describe('MCP sign-in helpers', () => {
  it('reads a bearer token', () => {
    expect(bearerToken(new Request('http://x', { headers: { Authorization: 'Bearer abc' } }))).toBe('abc');
    expect(bearerToken(new Request('http://x', { headers: { Authorization: 'bearer  abc ' } }))).toBe('abc');
    expect(bearerToken(new Request('http://x', { headers: { Authorization: 'Basic abc' } }))).toBeNull();
    expect(bearerToken(new Request('http://x'))).toBeNull();
  });

  it('reads the client_id claim, and tolerates junk', () => {
    const jwt = (claims: object) => `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s`;
    expect(clientIdFromToken(jwt({ client_id: 'abc' }))).toBe('abc');
    expect(clientIdFromToken(jwt({ sub: 'u' }))).toBeNull();
    expect(clientIdFromToken('not-a-jwt')).toBeNull();
    expect(clientIdFromToken('a.%%%.c')).toBeNull();
  });

  it('publishes the OAuth metadata that points at Supabase Auth', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://abc.supabase.co/');
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://hostfi.ai/');
    const res = await metadataGET();
    const body = await res.json();
    expect(body.resource).toBe('https://hostfi.ai/api/mcp');
    expect(body.authorization_servers).toEqual(['https://abc.supabase.co/auth/v1']);
    vi.unstubAllEnvs();
  });
});
