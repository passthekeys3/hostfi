import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';

const A = '11111111-1111-4111-8111-111111111111'; // active
const B = '22222222-2222-4222-8222-222222222222'; // inactive
const C = '33333333-3333-4333-8333-333333333333'; // someone else's

const h = vi.hoisted(() => ({
  properties: [] as { id: string; name: string; status: string | null; user_id: string }[],
  revenueRow: null as { property_id: string } | null,
  inserted: [] as Record<string, unknown>[],
  updated: [] as Record<string, unknown>[],
}));

vi.mock('@/lib/auth', () => ({ authenticateRequest: vi.fn() }));
vi.mock('@/lib/rate-limit', () => ({ createRateLimiter: vi.fn(() => vi.fn(() => false)) }));
vi.mock('@/lib/expense-categories', () => ({ EXPENSE_CATEGORY_CONFIG: {} }));

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from(table: string) {
      const ctx: { userId?: string; ids?: string[]; op: string } = { op: 'select' };
      const chain: Record<string, unknown> = {
        select: () => chain,
        eq: (col: string, v: string) => {
          if (col === 'user_id') ctx.userId = v;
          return chain;
        },
        in: (_c: string, ids: string[]) => {
          ctx.ids = ids;
          return chain;
        },
        maybeSingle: () => Promise.resolve({ data: h.revenueRow, error: null }),
        insert: (rows: Record<string, unknown> | Record<string, unknown>[]) => {
          ctx.op = 'insert';
          h.inserted.push(...(Array.isArray(rows) ? rows : [rows]));
          return chain;
        },
        update: (u: Record<string, unknown>) => {
          ctx.op = 'update';
          h.updated.push(u);
          return chain;
        },
        then: (res: (v: unknown) => unknown) => {
          if (ctx.op !== 'select') return Promise.resolve({ data: [], error: null }).then(res);
          const data =
            table === 'properties'
              ? h.properties.filter((p) => p.user_id === ctx.userId && (ctx.ids ?? []).includes(p.id))
              : [];
          return Promise.resolve({ data, error: null }).then(res);
        },
      };
      return chain;
    },
  }),
}));

import { authenticateRequest } from '@/lib/auth';
import { POST as importExpenses } from '@/app/api/expenses/import/route';
import { POST as importRevenue } from '@/app/api/revenue/import/route';
import { PUT as updateRevenue } from '@/app/api/revenue/update/route';
import { INACTIVE_PROPERTY_MESSAGE } from '@/lib/property-status';

function req(url: string, method: string, body: unknown) {
  return new NextRequest(`http://localhost:3000${url}`, {
    method,
    headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '127.0.0.1' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  h.inserted = [];
  h.updated = [];
  h.revenueRow = null;
  h.properties = [
    { id: A, name: 'Beach House', status: 'active', user_id: 'u1' },
    { id: B, name: 'Cabin', status: 'inactive', user_id: 'u1' },
    { id: C, name: 'Not mine', status: 'active', user_id: 'u2' },
  ];
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://localhost:54321');
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-key');
  vi.mocked(authenticateRequest).mockResolvedValue({ authenticated: true, userId: 'u1', email: 'x@example.com' });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('POST /api/expenses/import with inactive or foreign properties', () => {
  const row = (property_id: string, description: string) => ({
    date: '2026-06-01',
    amount: 50,
    description,
    property: 'Some name',
    property_id,
    category: 'other',
    vendor: '',
    notes: '',
  });

  it('imports active rows, skips inactive and foreign ones, and explains why', async () => {
    const res = await importExpenses(
      req('/api/expenses/import', 'POST', {
        expenses: [row(A, 'ok'), row(B, 'inactive 1'), row(B, 'inactive 2'), row(C, 'foreign')],
      })
    );
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.imported).toBe(1);
    expect(body.skipped).toBe(3);
    expect(body.notices).toHaveLength(1);
    expect(body.notices[0]).toContain('"Cabin"');
    expect(body.notices[0]).toContain('2 rows');
    expect(body.errors.some((e: string) => e.includes('could not match'))).toBe(true);
    expect(h.inserted).toHaveLength(1);
    expect(h.inserted[0].property_id).toBe(A);
  });

  it('writes nothing when every row is on an inactive property', async () => {
    const res = await importExpenses(req('/api/expenses/import', 'POST', { expenses: [row(B, 'only one')] }));
    const body = await res.json();
    expect(body.imported).toBe(0);
    expect(body.notices[0]).toContain('1 row for "Cabin" was skipped');
    expect(h.inserted).toHaveLength(0);
  });
});

describe('POST /api/revenue/import with inactive or foreign properties', () => {
  const entry = (property_id: string, code: string) => ({
    property_id,
    check_in: '2026-06-01',
    check_out: '2026-06-05',
    amount: 500,
    confirmation_code: code,
  });

  it('skips inactive and foreign properties, importing the rest', async () => {
    const res = await importRevenue(
      req('/api/revenue/import', 'POST', { entries: [entry(A, 'a'), entry(B, 'b'), entry(C, 'c')] })
    );
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.imported).toBe(1);
    expect(body.skipped).toBe(2);
    expect(body.notices).toHaveLength(1);
    expect(body.notices[0]).toContain('"Cabin"');
    expect(h.inserted).toHaveLength(1);
    expect(h.inserted[0].property_id).toBe(A);
  });
});

describe('PUT /api/revenue/update property moves', () => {
  it('refuses moving an entry onto an inactive property', async () => {
    h.revenueRow = { property_id: A };
    const res = await updateRevenue(req('/api/revenue/update', 'PUT', { id: 'r1', property_id: B }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(INACTIVE_PROPERTY_MESSAGE);
    expect(h.updated).toHaveLength(0);
  });

  it('refuses moving an entry onto someone else\'s property', async () => {
    h.revenueRow = { property_id: A };
    const res = await updateRevenue(req('/api/revenue/update', 'PUT', { id: 'r1', property_id: C }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('Property not found');
    expect(h.updated).toHaveLength(0);
  });

  it('allows editing an entry that stays on its inactive property', async () => {
    h.revenueRow = { property_id: B };
    const res = await updateRevenue(req('/api/revenue/update', 'PUT', { id: 'r1', property_id: B, amount: 600 }));
    expect(res.status).toBe(200);
    expect(h.updated).toHaveLength(1);
  });

  it('allows moving to another active property', async () => {
    h.revenueRow = { property_id: B };
    const res = await updateRevenue(req('/api/revenue/update', 'PUT', { id: 'r1', property_id: A }));
    expect(res.status).toBe(200);
  });

  it('404s when the entry is not the user\'s', async () => {
    h.revenueRow = null;
    const res = await updateRevenue(req('/api/revenue/update', 'PUT', { id: 'r1', property_id: A }));
    expect(res.status).toBe(404);
  });
});
