import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const PROPERTY_ID = '11111111-1111-4111-8111-111111111111';
const TRIP_ID = '33333333-3333-4333-8333-333333333333';

interface Config {
  plan?: string;
  property?: { id: string } | null;
  existing?: Record<string, unknown> | null;
  insertError?: { code: string } | null;
  deleted?: unknown[];
}

let config: Config = {};
let calls: Array<{ table: string; op: string; payload?: unknown; filters?: Array<[string, unknown]> }> = [];

function fakeClient() {
  return {
    from(table: string) {
      const q: Record<string, unknown> & { op: string } = { op: 'select' };
      const filters: Array<[string, unknown]> = [];
      let single = false;
      const result = () => {
        if (table === 'profiles') return { data: { plan: config.plan ?? 'free' }, error: null };
        if (table === 'properties') return { data: config.property ?? null, error: null };
        if (q.op === 'insert') {
          return config.insertError
            ? { data: null, error: config.insertError }
            : { data: { id: TRIP_ID, ...(q.payload as object) }, error: null };
        }
        if (q.op === 'update') return { data: { id: TRIP_ID, ...(q.payload as object) }, error: null };
        if (q.op === 'delete') return { data: config.deleted ?? [], error: null };
        return { data: single ? (config.existing ?? null) : [], error: null };
      };
      const self = q as Record<string, unknown>;
      const chain = () => self;
      self.select = () => { if (q.op === 'select') calls.push({ table, op: 'select', filters }); return self; };
      self.eq = (col: string, val: unknown) => { filters.push([col, val]); return self; };
      self.gte = (col: string, val: unknown) => { filters.push([`gte:${col}`, val]); return self; };
      self.lte = (col: string, val: unknown) => { filters.push([`lte:${col}`, val]); return self; };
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
  trip_date: '2025-03-01',
  purpose: 'Guest turnover',
  miles: 12.5,
  round_trip: true,
};

const get = (qs = '') => new NextRequest(`https://hostfi.ai/api/mileage${qs}`);
const post = (body: unknown) =>
  new NextRequest('https://hostfi.ai/api/mileage', { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });
const patch = (body: unknown) =>
  new NextRequest(`https://hostfi.ai/api/mileage/${TRIP_ID}`, { method: 'PATCH', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });
const params = { params: Promise.resolve({ id: TRIP_ID }) };

describe('/api/mileage', () => {
  beforeEach(() => {
    config = { property: { id: PROPERTY_ID } };
    calls = [];
    authFails = false;
  });

  it('requires sign-in', async () => {
    authFails = true;
    const { GET } = await import('../mileage/route');
    expect((await GET(get())).status).toBe(401);
  });

  it('is free on every plan', async () => {
    config.plan = 'free';
    const { GET, POST } = await import('../mileage/route');
    expect((await GET(get())).status).toBe(200);
    expect((await POST(post(validBody))).status).toBe(201);
    expect(calls.some(c => c.table === 'profiles')).toBe(false);
  });

  it('lists the user\'s trips and filters by year', async () => {
    const { GET } = await import('../mileage/route');
    expect((await GET(get('?year=2025'))).status).toBe(200);
    const filtered = calls.filter(c => c.table === 'mileage_trips').at(-1)?.filters ?? [];
    expect(filtered).toContainEqual(['user_id', 'user-1']);
    expect(filtered).toContainEqual(['gte:trip_date', '2025-01-01']);
    expect(filtered).toContainEqual(['lte:trip_date', '2025-12-31']);
    expect((await GET(get('?year=abc'))).status).toBe(400);
  });

  it('creates a trip for the signed-in user', async () => {
    const { POST } = await import('../mileage/route');
    const res = await POST(post({ ...validBody, user_id: 'attacker' }));
    expect(res.status).toBe(201);
    const inserted = calls.find(c => c.op === 'insert')?.payload as Record<string, unknown>;
    expect(inserted.user_id).toBe('user-1');
    expect(inserted.miles).toBe(12.5);
    expect(inserted.round_trip).toBe(true);
  });

  it('allows a trip with no property without looking one up', async () => {
    const { POST } = await import('../mileage/route');
    expect((await POST(post({ ...validBody, property_id: null }))).status).toBe(201);
    expect(calls.some(c => c.table === 'properties')).toBe(false);
    expect((calls.find(c => c.op === 'insert')?.payload as Record<string, unknown>).property_id).toBeNull();
  });

  it('rejects a property that is not the user\'s', async () => {
    config.property = null;
    const { POST } = await import('../mileage/route');
    expect((await POST(post(validBody))).status).toBe(400);
    expect(calls.some(c => c.op === 'insert')).toBe(false);
  });

  it('rejects invalid input', async () => {
    const { POST } = await import('../mileage/route');
    expect((await POST(post({ ...validBody, miles: 0 }))).status).toBe(400);
    expect((await POST(post({ ...validBody, miles: 2001 }))).status).toBe(400);
    expect((await POST(post({ ...validBody, purpose: '' }))).status).toBe(400);
    expect((await POST(post({ ...validBody, trip_date: '2999-01-01' }))).status).toBe(400);
    expect((await POST(post({ ...validBody, trip_date: 'nope' }))).status).toBe(400);
    expect((await POST(post('nope'))).status).toBe(400);
    expect((await POST(post([]))).status).toBe(400);
    expect(calls.some(c => c.op === 'insert')).toBe(false);
  });

  it('accepts tomorrow (UTC) for time zones, but nothing later', async () => {
    const { POST } = await import('../mileage/route');
    const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
    expect((await POST(post({ ...validBody, trip_date: day(1) }))).status).toBe(201);
    expect((await POST(post({ ...validBody, trip_date: day(2) }))).status).toBe(400);
  });

  it('reports a database failure', async () => {
    config.insertError = { code: '500' };
    const { POST } = await import('../mileage/route');
    expect((await POST(post(validBody))).status).toBe(500);
  });

  it('updates a trip, merging with the stored one and validating the result', async () => {
    config.existing = { id: TRIP_ID, property_id: PROPERTY_ID, trip_date: '2025-03-01', purpose: 'Old', start_location: null, end_location: null, miles: '10.0', round_trip: false };
    const { PATCH } = await import('../mileage/[id]/route');
    const res = await PATCH(patch({ purpose: 'New', property_id: null }), params);
    expect(res.status).toBe(200);
    const updated = calls.find(c => c.op === 'update')?.payload as Record<string, unknown>;
    expect(updated).toMatchObject({ purpose: 'New', property_id: null, miles: 10, trip_date: '2025-03-01' });
    expect(updated.user_id).toBeUndefined();
    expect((await PATCH(patch({ miles: -1 }), params)).status).toBe(400);
  });

  it('404s an update for a trip that is not the user\'s', async () => {
    config.existing = null;
    const { PATCH } = await import('../mileage/[id]/route');
    expect((await PATCH(patch({ purpose: 'x' }), params)).status).toBe(404);
    expect(calls.some(c => c.op === 'update')).toBe(false);
  });

  it('deletes only the signed-in user\'s trip', async () => {
    const { DELETE } = await import('../mileage/[id]/route');
    const req = new NextRequest(`https://hostfi.ai/api/mileage/${TRIP_ID}`, { method: 'DELETE' });
    expect((await DELETE(req, params)).status).toBe(404);
    config.deleted = [{ id: TRIP_ID }];
    expect((await DELETE(req, params)).status).toBe(200);
    const bad = await DELETE(req, { params: Promise.resolve({ id: 'not-a-uuid' }) });
    expect(bad.status).toBe(404);
  });
});
