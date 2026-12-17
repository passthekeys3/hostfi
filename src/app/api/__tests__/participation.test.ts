import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const PROPERTY_ID = '11111111-1111-4111-8111-111111111111';
const ENTRY_ID = '33333333-3333-4333-8333-333333333333';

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
      const result = () => {
        if (table === 'profiles') return { data: { plan: config.plan ?? 'pro' }, error: null };
        if (table === 'properties') return { data: config.property ?? null, error: null };
        if (q.op === 'insert') {
          return config.insertError
            ? { data: null, error: config.insertError }
            : { data: { id: ENTRY_ID, ...(q.payload as object) }, error: null };
        }
        if (q.op === 'update') return { data: { id: ENTRY_ID, ...(q.payload as object) }, error: null };
        if (q.op === 'delete') return { data: config.deleted ?? [], error: null };
        return { data: single ? (config.existing ?? null) : [], error: null };
      };
      let single = false;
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
  work_date: '2025-03-01',
  person: 'self',
  hours: 2,
  category: 'cleaning_turnover',
};

const get = (qs = '') => new NextRequest(`https://hostfi.ai/api/participation${qs}`);
const post = (body: unknown) =>
  new NextRequest('https://hostfi.ai/api/participation', { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });
const patch = (body: unknown) =>
  new NextRequest(`https://hostfi.ai/api/participation/${ENTRY_ID}`, { method: 'PATCH', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });
const params = { params: Promise.resolve({ id: ENTRY_ID }) };

describe('/api/participation', () => {
  beforeEach(() => {
    config = { property: { id: PROPERTY_ID } };
    calls = [];
    authFails = false;
  });

  it('requires sign-in', async () => {
    authFails = true;
    const { GET } = await import('../participation/route');
    expect((await GET(get())).status).toBe(401);
  });

  it('is plan-gated like the tax page', async () => {
    config.plan = 'free';
    const { GET, POST } = await import('../participation/route');
    expect((await GET(get())).status).toBe(403);
    expect((await POST(post(validBody))).status).toBe(403);
    expect(calls.filter(c => c.table === 'participation_hours')).toEqual([]);
  });

  it('lists the user\'s entries and filters by year', async () => {
    const { GET } = await import('../participation/route');
    expect((await GET(get())).status).toBe(200);
    expect((await GET(get('?year=2025'))).status).toBe(200);
    const filtered = calls.filter(c => c.table === 'participation_hours').at(-1)?.filters ?? [];
    expect(filtered).toContainEqual(['user_id', 'user-1']);
    expect(filtered).toContainEqual(['gte:work_date', '2025-01-01']);
    expect(filtered).toContainEqual(['lte:work_date', '2025-12-31']);
    expect((await GET(get('?year=abc'))).status).toBe(400);
  });

  it('creates an entry for the signed-in user', async () => {
    const { POST } = await import('../participation/route');
    const res = await POST(post({ ...validBody, user_id: 'attacker' }));
    expect(res.status).toBe(201);
    const inserted = calls.find(c => c.op === 'insert')?.payload as Record<string, unknown>;
    expect(inserted.user_id).toBe('user-1');
    expect(inserted.hours).toBe(2);
  });

  it('rejects a property that is not the user\'s', async () => {
    config.property = null;
    const { POST } = await import('../participation/route');
    expect((await POST(post(validBody))).status).toBe(400);
    expect(calls.some(c => c.op === 'insert')).toBe(false);
  });

  it('rejects invalid input', async () => {
    const { POST } = await import('../participation/route');
    expect((await POST(post({ ...validBody, hours: 0 }))).status).toBe(400);
    expect((await POST(post({ ...validBody, hours: 25 }))).status).toBe(400);
    expect((await POST(post({ ...validBody, person: 'other' }))).status).toBe(400);
    expect((await POST(post({ ...validBody, worker_name: 'Sam' }))).status).toBe(400);
    expect((await POST(post({ ...validBody, category: 'x' }))).status).toBe(400);
    expect((await POST(post({ ...validBody, work_date: '2999-01-01' }))).status).toBe(400);
    expect((await POST(post('nope'))).status).toBe(400);
    expect(calls.some(c => c.op === 'insert')).toBe(false);
  });

  describe('work date vs server clock', () => {
    afterEach(() => { vi.useRealTimers(); });

    it('accepts the host\'s own today when it is ahead of the UTC date, but not a day further', async () => {
      vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-06-10T10:00:00Z') });
      const { POST } = await import('../participation/route');
      expect((await POST(post({ ...validBody, work_date: '2026-06-11' }))).status).toBe(201);
      expect((await POST(post({ ...validBody, work_date: '2026-06-12' }))).status).toBe(400);
    });

    it('accepts the host\'s own today in the evening in the Americas (UTC already tomorrow)', async () => {
      vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-06-10T03:30:00Z') });
      const { POST } = await import('../participation/route');
      expect((await POST(post({ ...validBody, work_date: '2026-06-09' }))).status).toBe(201);
      expect((await POST(post({ ...validBody, work_date: '2026-06-10' }))).status).toBe(201);
    });
  });

  it('accepts someone else with a name', async () => {
    const { POST } = await import('../participation/route');
    expect((await POST(post({ ...validBody, person: 'other', worker_name: ' Maria ' }))).status).toBe(201);
    expect((calls.find(c => c.op === 'insert')?.payload as Record<string, unknown>).worker_name).toBe('Maria');
  });

  it('PATCH validates the merged entry', async () => {
    config.existing = { ...validBody, id: ENTRY_ID, worker_name: null, description: null };
    const { PATCH } = await import('../participation/[id]/route');
    expect((await PATCH(patch({ hours: 3 }), params)).status).toBe(200);
    expect((calls.find(c => c.op === 'update')?.payload as Record<string, unknown>).hours).toBe(3);
    expect((await PATCH(patch({ hours: 30 }), params)).status).toBe(400);
    expect((await PATCH(patch({ person: 'other' }), params)).status).toBe(400);
    expect((await PATCH(patch({ person: 'other', worker_name: 'Sam' }), params)).status).toBe(200);
  });

  it('PATCH clears the worker name when switching away from someone else', async () => {
    config.existing = { ...validBody, id: ENTRY_ID, person: 'other', worker_name: 'Sam', description: null };
    const { PATCH } = await import('../participation/[id]/route');
    expect((await PATCH(patch({ person: 'spouse' }), params)).status).toBe(200);
    expect((calls.find(c => c.op === 'update')?.payload as Record<string, unknown>).worker_name).toBeNull();
  });

  it('PATCH and DELETE return 404 for entries that are not found', async () => {
    const { PATCH, DELETE } = await import('../participation/[id]/route');
    config.existing = null;
    expect((await PATCH(patch({ hours: 1 }), params)).status).toBe(404);
    config.deleted = [];
    const del = new NextRequest(`https://hostfi.ai/api/participation/${ENTRY_ID}`, { method: 'DELETE' });
    expect((await DELETE(del, params)).status).toBe(404);
    config.deleted = [{ id: ENTRY_ID }];
    expect((await DELETE(del, params)).status).toBe(200);
  });
});
