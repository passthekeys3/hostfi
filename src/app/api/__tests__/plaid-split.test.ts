import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const inserts: unknown[] = [];

function fakeClient() {
  return {
    from(table: string) {
      const self: Record<string, unknown> = {};
      let op = 'select';
      const result = () => {
        if (table === 'expenses') return { data: { id: 'e1', amount: 100, user_id: 'user-1' }, error: null };
        if (table === 'properties') return { data: [{ id: 'p1' }, { id: 'p2' }], error: null };
        return { data: null, error: null };
      };
      self.select = () => self;
      self.eq = () => self;
      self.in = () => self;
      self.update = () => { op = 'update'; return self; };
      self.delete = () => { op = 'delete'; return self; };
      self.insert = (rows: unknown) => { op = 'insert'; inserts.push(rows); return self; };
      self.single = () => Promise.resolve(result());
      self.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) =>
        Promise.resolve(op === 'select' ? result() : { data: null, error: null }).then(res, rej);
      return self;
    },
  };
}

vi.mock('@/lib/auth', () => ({ authenticateRequest: async () => ({ authenticated: true, userId: 'user-1' }) }));
vi.mock('@/lib/supabase/service', () => ({ getServiceClient: () => fakeClient() }));

const { POST } = await import('../integrations/plaid/split/route');

function post(splits: unknown) {
  return POST(new NextRequest('http://localhost/api/integrations/plaid/split', {
    method: 'POST',
    body: JSON.stringify({ expense_id: 'e1', splits }),
  }));
}

describe('POST /api/integrations/plaid/split', () => {
  beforeEach(() => { inserts.length = 0; });

  it('accepts positive amounts that add up to the expense', async () => {
    const res = await post([{ property_id: 'p1', amount: 60 }, { property_id: 'p2', amount: 40 }]);
    expect(res.status).toBe(200);
    expect(inserts).toHaveLength(1);
  });

  it('rejects a negative amount even when the total matches', async () => {
    const res = await post([{ property_id: 'p1', amount: 150 }, { property_id: 'p2', amount: -50 }]);
    expect(res.status).toBe(400);
    expect(inserts).toHaveLength(0);
  });

  it('rejects string or missing amounts', async () => {
    expect((await post([{ property_id: 'p1', amount: '60' }, { property_id: 'p2', amount: 40 }])).status).toBe(400);
    expect((await post([{ property_id: 'p1' }, { property_id: 'p2', amount: 100 }])).status).toBe(400);
  });

  it('rejects the same property twice', async () => {
    const res = await post([{ property_id: 'p1', amount: 50 }, { property_id: 'p1', amount: 50 }]);
    expect(res.status).toBe(400);
  });

  it('rejects an out-of-range percentage', async () => {
    const res = await post([{ property_id: 'p1', amount: 60, percentage: 160 }, { property_id: 'p2', amount: 40 }]);
    expect(res.status).toBe(400);
  });
});
