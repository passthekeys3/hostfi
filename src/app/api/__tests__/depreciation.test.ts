import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const PROPERTY_ID = '11111111-1111-4111-8111-111111111111';
const EXPENSE_ID = '22222222-2222-4222-8222-222222222222';
const ASSET_ID = '33333333-3333-4333-8333-333333333333';

interface Config {
  plan?: string;
  property?: { id: string; property_type: string } | null;
  expense?: { id: string; property_id: string } | null;
  existing?: Record<string, unknown> | null;
  insertError?: { code: string } | null;
  deleted?: unknown[];
}

let config: Config = {};
let calls: Array<{ table: string; op: string; payload?: unknown }> = [];

function fakeClient() {
  return {
    from(table: string) {
      const q: Record<string, unknown> & { op: string } = { op: 'select' };
      const result = () => {
        if (table === 'profiles') return { data: { plan: config.plan ?? 'pro' }, error: null };
        if (table === 'properties') return { data: config.property ?? null, error: null };
        if (table === 'expenses') return { data: config.expense ?? null, error: null };
        if (q.op === 'insert') {
          return config.insertError
            ? { data: null, error: config.insertError }
            : { data: { id: ASSET_ID, ...(q.payload as object) }, error: null };
        }
        if (q.op === 'update') return { data: { id: ASSET_ID, ...(q.payload as object) }, error: null };
        if (q.op === 'delete') return { data: config.deleted ?? [], error: null };
        return { data: single ? (config.existing ?? null) : [], error: null };
      };
      let single = false;
      const self = q as Record<string, unknown>;
      const chain = () => self;
      self.select = chain;
      self.eq = chain;
      self.order = chain;
      self.insert = (payload: unknown) => { q.op = 'insert'; self.payload = payload; calls.push({ table, op: 'insert', payload }); return self; };
      self.update = (payload: unknown) => { q.op = 'update'; self.payload = payload; calls.push({ table, op: 'update', payload }); return self; };
      self.delete = () => { q.op = 'delete'; calls.push({ table, op: 'delete' }); return self; };
      self.single = () => { single = true; return Promise.resolve(result()); };
      self.maybeSingle = () => { single = true; return Promise.resolve(result()); };
      self.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(result()).then(res, rej);
      return self;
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

const validBody = {
  property_id: PROPERTY_ID,
  name: 'Sofa',
  asset_class: 'furniture_appliances',
  cost_basis: 1200,
  placed_in_service: '2025-03-01',
  recovery_years: 5,
};

const post = (body: unknown) =>
  new NextRequest('https://hostfi.ai/api/depreciation', { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });
const patch = (body: unknown) =>
  new NextRequest(`https://hostfi.ai/api/depreciation/${ASSET_ID}`, { method: 'PATCH', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });
const params = { params: Promise.resolve({ id: ASSET_ID }) };

describe('/api/depreciation', () => {
  beforeEach(() => {
    config = { property: { id: PROPERTY_ID, property_type: 'str' } };
    calls = [];
    authFails = false;
  });

  it('requires sign-in', async () => {
    authFails = true;
    const { GET } = await import('../depreciation/route');
    expect((await GET()).status).toBe(401);
  });

  it('is plan-gated like the tax page', async () => {
    config.plan = 'free';
    const { GET, POST } = await import('../depreciation/route');
    expect((await GET()).status).toBe(403);
    expect((await POST(post(validBody))).status).toBe(403);
    expect(calls).toEqual([]);
  });

  it('creates an asset for the signed-in user', async () => {
    const { POST } = await import('../depreciation/route');
    const res = await POST(post({ ...validBody, user_id: 'attacker' }));
    expect(res.status).toBe(201);
    const inserted = calls.find(c => c.op === 'insert')?.payload as Record<string, unknown>;
    expect(inserted.user_id).toBe('user-1');
    expect(inserted.cost_basis).toBe(1200);
  });

  it('rejects a building asset on an arbitrage property', async () => {
    config.property = { id: PROPERTY_ID, property_type: 'arbitrage' };
    const { POST } = await import('../depreciation/route');
    const res = await POST(post({ ...validBody, asset_class: 'building', recovery_years: 27.5 }));
    expect(res.status).toBe(400);
    expect(calls.some(c => c.op === 'insert')).toBe(false);
  });

  it('rejects a property that is not the user\'s', async () => {
    config.property = null;
    const { POST } = await import('../depreciation/route');
    expect((await POST(post(validBody))).status).toBe(400);
  });

  it('rejects bad recovery years, bonus on a building, and land value on non-buildings', async () => {
    const { POST } = await import('../depreciation/route');
    expect((await POST(post({ ...validBody, recovery_years: 10 }))).status).toBe(400);
    expect((await POST(post({ ...validBody, asset_class: 'building', recovery_years: 39, bonus: true }))).status).toBe(400);
    expect((await POST(post({ ...validBody, land_value: 10 }))).status).toBe(400);
    expect((await POST(post({ ...validBody, asset_class: 'building', recovery_years: 39, cost_basis: 100, land_value: 200 }))).status).toBe(400);
  });

  it('rejects an expense that is not the user\'s or is on another property', async () => {
    const { POST } = await import('../depreciation/route');
    config.expense = null;
    expect((await POST(post({ ...validBody, expense_id: EXPENSE_ID }))).status).toBe(400);
    config.expense = { id: EXPENSE_ID, property_id: '99999999-9999-4999-8999-999999999999' };
    expect((await POST(post({ ...validBody, expense_id: EXPENSE_ID }))).status).toBe(400);
    config.expense = { id: EXPENSE_ID, property_id: PROPERTY_ID };
    expect((await POST(post({ ...validBody, expense_id: EXPENSE_ID }))).status).toBe(201);
  });

  it('returns 409 when the expense is already linked to an asset', async () => {
    config.expense = { id: EXPENSE_ID, property_id: PROPERTY_ID };
    config.insertError = { code: '23505' };
    const { POST } = await import('../depreciation/route');
    expect((await POST(post({ ...validBody, expense_id: EXPENSE_ID }))).status).toBe(409);
  });

  it('PATCH validates the merged asset', async () => {
    config.existing = { ...validBody, id: ASSET_ID, expense_id: null, land_value: 0, bonus: false, disposed_on: null, notes: null };
    const { PATCH } = await import('../depreciation/[id]/route');
    expect((await PATCH(patch({ name: 'Big sofa' }), params)).status).toBe(200);
    expect((calls.find(c => c.op === 'update')?.payload as Record<string, unknown>).name).toBe('Big sofa');
    expect((await PATCH(patch({ asset_class: 'building' }), params)).status).toBe(400); // 5 years is not a building life
    expect((await PATCH(patch({ recovery_years: 27.5 }), params)).status).toBe(400);
  });

  it('PATCH and DELETE return 404 for assets that are not found', async () => {
    const { PATCH, DELETE } = await import('../depreciation/[id]/route');
    config.existing = null;
    expect((await PATCH(patch({ name: 'x' }), params)).status).toBe(404);
    config.deleted = [];
    const del = new NextRequest(`https://hostfi.ai/api/depreciation/${ASSET_ID}`, { method: 'DELETE' });
    expect((await DELETE(del, params)).status).toBe(404);
    config.deleted = [{ id: ASSET_ID }];
    expect((await DELETE(del, params)).status).toBe(200);
  });
});
