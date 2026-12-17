import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const PROPERTY_ID = '11111111-1111-4111-8111-111111111111';
const PERMIT_ID = '33333333-3333-4333-8333-333333333333';

interface Config {
  plan?: string;
  property?: { id: string } | null;
  existing?: Record<string, unknown> | null;
  list?: Record<string, unknown>[];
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
            : { data: { id: PERMIT_ID, ...(q.payload as object) }, error: null };
        }
        if (q.op === 'update') return { data: { id: PERMIT_ID, ...(q.payload as object) }, error: null };
        if (q.op === 'delete') return { data: config.deleted ?? [], error: null };
        return { data: single ? (config.existing ?? null) : (config.list ?? []), error: null };
      };
      const self = q as Record<string, unknown>;
      self.select = () => { if (q.op === 'select') calls.push({ table, op: 'select', filters }); return self; };
      self.eq = (col: string, val: unknown) => { filters.push([col, val]); return self; };
      self.order = () => self;
      self.insert = (payload: unknown) => { q.op = 'insert'; self.payload = payload; calls.push({ table, op: 'insert', payload }); return self; };
      self.update = (payload: unknown) => { q.op = 'update'; self.payload = payload; calls.push({ table, op: 'update', payload, filters }); return self; };
      self.delete = () => { q.op = 'delete'; calls.push({ table, op: 'delete', filters }); return self; };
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
  jurisdiction: 'Austin, TX',
  permit_type: 'STR permit',
  permit_number: 'A-1',
  issued_on: '2025-07-01',
  expires_on: '2026-07-01',
  renewal_fee: 150,
  renewal_url: 'https://austin.gov/renew',
};

const post = (body: unknown) =>
  new NextRequest('https://hostfi.ai/api/permits', { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });
const patch = (body: unknown, id = PERMIT_ID) =>
  new NextRequest(`https://hostfi.ai/api/permits/${id}`, { method: 'PATCH', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });
const del = (id = PERMIT_ID) => new NextRequest(`https://hostfi.ai/api/permits/${id}`, { method: 'DELETE' });
const params = (id = PERMIT_ID) => ({ params: Promise.resolve({ id }) });

describe('/api/permits', () => {
  beforeEach(() => {
    config = { property: { id: PROPERTY_ID } };
    calls = [];
    authFails = false;
  });

  it('requires sign-in', async () => {
    authFails = true;
    const { GET, POST } = await import('../permits/route');
    expect((await GET()).status).toBe(401);
    expect((await POST(post(validBody))).status).toBe(401);
    const { PATCH, DELETE } = await import('../permits/[id]/route');
    expect((await PATCH(patch({}), params())).status).toBe(401);
    expect((await DELETE(del(), params())).status).toBe(401);
  });

  it('is free on all plans (no plan gate)', async () => {
    config.plan = 'free';
    const { GET, POST } = await import('../permits/route');
    expect((await GET()).status).toBe(200);
    expect((await POST(post(validBody))).status).toBe(201);
    expect(calls.some(c => c.table === 'profiles')).toBe(false);
  });

  it('lists only the signed-in user\'s permits and returns fees as numbers', async () => {
    config.list = [{ id: PERMIT_ID, renewal_fee: '150.00', expires_on: '2026-07-01' }];
    const { GET } = await import('../permits/route');
    const res = await GET();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.permits[0].renewal_fee).toBe(150);
    const filters = calls.find(c => c.table === 'property_permits')?.filters ?? [];
    expect(filters).toContainEqual(['user_id', 'user-1']);
  });

  it('creates a permit for the signed-in user, ignoring user_id and reminder state in the body', async () => {
    const { POST } = await import('../permits/route');
    const res = await POST(post({ ...validBody, user_id: 'attacker', last_reminder_days: 0, id: 'x' }));
    expect(res.status).toBe(201);
    const inserted = calls.find(c => c.op === 'insert')?.payload as Record<string, unknown>;
    expect(inserted.user_id).toBe('user-1');
    expect(inserted).not.toHaveProperty('last_reminder_days');
    expect(inserted).not.toHaveProperty('id');
    expect(inserted.renewal_fee).toBe(150);
  });

  it('rejects a property that is not the user\'s', async () => {
    config.property = null;
    const { POST } = await import('../permits/route');
    expect((await POST(post(validBody))).status).toBe(400);
    expect(calls.some(c => c.op === 'insert')).toBe(false);
    const propertyLookup = calls.find(c => c.table === 'properties')?.filters ?? [];
    expect(propertyLookup).toContainEqual(['user_id', 'user-1']);
  });

  it('rejects invalid input without writing', async () => {
    const { POST } = await import('../permits/route');
    expect((await POST(post({ ...validBody, jurisdiction: '' }))).status).toBe(400);
    expect((await POST(post({ ...validBody, permit_type: 'x' }))).status).toBe(400);
    expect((await POST(post({ ...validBody, expires_on: '2026-02-30' }))).status).toBe(400);
    expect((await POST(post({ ...validBody, issued_on: '2027-01-01' }))).status).toBe(400);
    expect((await POST(post({ ...validBody, renewal_fee: -5 }))).status).toBe(400);
    expect((await POST(post({ ...validBody, renewal_url: 'javascript:alert(1)' }))).status).toBe(400);
    expect((await POST(post({ ...validBody, notes: 'x'.repeat(1001) }))).status).toBe(400);
    expect((await POST(post('nope'))).status).toBe(400);
    expect((await POST(post([]))).status).toBe(400);
    expect(calls.some(c => c.op === 'insert')).toBe(false);
  });

  it('returns 400 on malformed JSON', async () => {
    const { POST } = await import('../permits/route');
    const bad = new NextRequest('https://hostfi.ai/api/permits', { method: 'POST', body: '{', headers: { 'Content-Type': 'application/json' } });
    expect((await POST(bad)).status).toBe(400);
  });

  it('updates the user\'s own permit, scoped by user_id', async () => {
    config.existing = { ...validBody, last_reminder_days: 30 };
    const { PATCH } = await import('../permits/[id]/route');
    const res = await PATCH(patch({ jurisdiction: 'Travis County' }), params());
    expect(res.status).toBe(200);
    const update = calls.find(c => c.op === 'update');
    expect((update?.payload as Record<string, unknown>).jurisdiction).toBe('Travis County');
    expect(update?.filters).toContainEqual(['user_id', 'user-1']);
    expect(update?.filters).toContainEqual(['id', PERMIT_ID]);
    // The expiry did not change, so reminder history is kept.
    expect(update?.payload).not.toHaveProperty('last_reminder_days');
  });

  it('clears reminder history when the expiry date changes (a renewal)', async () => {
    config.existing = { ...validBody, last_reminder_days: 0 };
    const { PATCH } = await import('../permits/[id]/route');
    expect((await PATCH(patch({ expires_on: '2027-07-01' }), params())).status).toBe(200);
    const update = calls.find(c => c.op === 'update')?.payload as Record<string, unknown>;
    expect(update.last_reminder_days).toBeNull();
    expect(update.expires_on).toBe('2027-07-01');
  });

  it('does not let a client set reminder state', async () => {
    config.existing = { ...validBody, last_reminder_days: 30 };
    const { PATCH } = await import('../permits/[id]/route');
    await PATCH(patch({ last_reminder_days: 0, user_id: 'attacker' }), params());
    const update = calls.find(c => c.op === 'update')?.payload as Record<string, unknown>;
    expect(update).not.toHaveProperty('last_reminder_days');
    expect(update).not.toHaveProperty('user_id');
  });

  it('validates the merged result, including a new property', async () => {
    config.existing = { ...validBody };
    config.property = null;
    const { PATCH } = await import('../permits/[id]/route');
    expect((await PATCH(patch({ property_id: '22222222-2222-4222-8222-222222222222' }), params())).status).toBe(400);
    config.property = { id: PROPERTY_ID };
    expect((await PATCH(patch({ expires_on: '2024-01-01' }), params())).status).toBe(400); // before issued_on
    expect((await PATCH(patch({ renewal_url: 'ftp://x.y' }), params())).status).toBe(400);
    expect(calls.some(c => c.op === 'update')).toBe(false);
  });

  it('returns 404 for a permit that is not the user\'s or does not exist', async () => {
    config.existing = null;
    const { PATCH, DELETE } = await import('../permits/[id]/route');
    expect((await PATCH(patch({ jurisdiction: 'X' }), params())).status).toBe(404);
    expect((await DELETE(del(), params())).status).toBe(404);
    expect((await PATCH(patch({}, 'not-a-uuid'), params('not-a-uuid'))).status).toBe(404);
    expect((await DELETE(del('not-a-uuid'), params('not-a-uuid'))).status).toBe(404);
    expect(calls.some(c => c.op === 'update')).toBe(false);
  });

  it('deletes only the user\'s own permit', async () => {
    config.deleted = [{ id: PERMIT_ID }];
    const { DELETE } = await import('../permits/[id]/route');
    expect((await DELETE(del(), params())).status).toBe(200);
    const filters = calls.find(c => c.op === 'delete')?.filters ?? [];
    expect(filters).toContainEqual(['user_id', 'user-1']);
    expect(filters).toContainEqual(['id', PERMIT_ID]);
  });
});
