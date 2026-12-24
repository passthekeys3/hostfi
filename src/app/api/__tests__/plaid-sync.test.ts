import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

type Row = Record<string, unknown>;
const h = vi.hoisted(() => ({
  tables: {} as Record<string, Record<string, unknown>[]>,
  fail: null as null | { table: string; op: string; code: string },
  sync: { added: [], modified: [], removed: [], nextCursor: 'c2', accounts: [] } as Record<string, unknown>,
}));

/** Small in-memory stand-in for the Supabase query builder. */
function makeDb() {
  return {
    from(table: string) {
      const rows = (h.tables[table] ??= []);
      let op = 'select';
      let one = false;
      let payload: Row = {};
      const tests: ((r: Row) => boolean)[] = [];
      const run = () => {
        if (h.fail && h.fail.table === table && h.fail.op === op) return { data: null, error: { message: 'boom', code: h.fail.code } };
        const hit = rows.filter(r => tests.every(t => t(r)));
        if (op === 'insert') rows.push({ id: `${table}-${rows.length}`, receipt_url: null, ...payload });
        if (op === 'update') hit.forEach(r => Object.assign(r, payload));
        if (op === 'delete') h.tables[table] = rows.filter(r => !hit.includes(r));
        const data = hit.map(r => ({ ...r }));
        return { data: op === 'insert' ? null : one ? data[0] ?? null : data, error: null };
      };
      const q: Record<string, unknown> = {
        select: () => q, single: () => { one = true; return q; }, order: () => q, range: () => q, limit: () => q, gte: () => q,
        insert: (r: Row) => { op = 'insert'; payload = r; return q; },
        update: (r: Row) => { op = 'update'; payload = r; return q; },
        upsert: () => { op = 'upsert'; return q; },
        delete: () => { op = 'delete'; return q; },
        eq: (c: string, v: unknown) => { tests.push(r => r[c] === v); return q; },
        is: (c: string, v: unknown) => { tests.push(r => (r[c] ?? null) === v); return q; },
        in: (c: string, v: unknown[]) => { tests.push(r => v.includes(r[c])); return q; },
        then: (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => Promise.resolve().then(run).then(res, rej),
      };
      return q;
    },
  };
}

vi.mock('@/lib/auth', () => ({ authenticateRequest: async () => ({ userId: 'u1', authenticated: true }) }));
vi.mock('@/lib/rate-limit', () => ({ createRateLimiter: () => () => false }));
vi.mock('@/lib/supabase/service', () => ({ getServiceClient: () => makeDb() }));
vi.mock('@/lib/integrations/plaid', () => ({
  isPlaidConfigured: () => true,
  mapPlaidCategory: () => 'other',
  fetchAllTransactions: async () => h.sync,
}));

import { POST } from '../integrations/plaid/sync/route';

const sync = async () => {
  const res = await POST(new NextRequest('https://hostfi.ai/api/integrations/plaid/sync', { method: 'POST' }));
  return { status: res.status, body: await res.json() };
};
const txn = (transaction_id: string, o: Row = {}) => ({
  transaction_id, account_id: 'a', amount: 40, date: '2026-12-10', name: 'Ace Hardware', merchant_name: 'Ace Hardware', pending: false, ...o,
});
const cursor = () => h.tables.plaid_items[0].sync_cursor;

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  h.fail = null;
  h.sync = { added: [], modified: [], removed: [], nextCursor: 'c2', accounts: [] };
  h.tables = {
    plaid_items: [{ id: 'i1', user_id: 'u1', status: 'active', access_token: 'access-x', sync_cursor: 'c1', institution_name: 'Chase' }],
    properties: [{ id: 'p1', user_id: 'u1' }],
    expenses: [], revenue: [],
  };
});

describe('plaid sync', () => {
  it('saves transactions, then moves the cursor', async () => {
    h.sync.added = [txn('t1')];
    const { body } = await sync();
    expect(body).toMatchObject({ added: 1, errors: [] });
    expect(h.tables.expenses).toHaveLength(1);
    expect(cursor()).toBe('c2');
  });

  it('keeps the cursor when a save fails, and the next sync recovers without duplicates', async () => {
    h.sync.added = [txn('t1')];
    h.fail = { table: 'expenses', op: 'insert', code: '57014' };
    const failed = await sync();
    expect(failed.body.added).toBe(0);
    expect(failed.body.errors).toHaveLength(1);
    expect(cursor()).toBe('c1');

    h.fail = null;
    await sync();
    await sync();
    expect(h.tables.expenses).toHaveLength(1);
    expect(cursor()).toBe('c2');
  });

  it('reports a row the database refuses without blocking later syncs', async () => {
    h.sync.added = [txn('t1')];
    h.fail = { table: 'expenses', op: 'insert', code: '23514' };
    expect((await sync()).body.rejected).toBe(1);
    expect(cursor()).toBe('c2');
  });

  it('marks an unpaid bill as paid when the bank shows the payment, without adding it again', async () => {
    h.tables.expenses = [{ id: 'e1', user_id: 'u1', property_id: 'p1', vendor: 'Ace Hardware', description: null, amount: 40, date: '2026-12-11', status: 'pending', source: 'recurring_auto', plaid_transaction_id: null }];
    h.sync.added = [txn('t1')];
    expect((await sync()).body).toMatchObject({ added: 0, matched: 1 });
    expect(h.tables.expenses).toMatchObject([{ id: 'e1', status: 'paid', plaid_transaction_id: 't1' }]);
  });

  it('leaves a bill unpaid when the match is only possible', async () => {
    h.tables.expenses = [{ id: 'e1', user_id: 'u1', property_id: 'p1', vendor: 'Ace Hardware', description: null, amount: 48, date: '2026-12-30', status: 'pending', source: 'manual', plaid_transaction_id: null }];
    h.sync.added = [txn('t1')];
    expect((await sync()).body).toMatchObject({ added: 0, matched: 1, needsReview: 1 });
    expect(h.tables.expenses).toMatchObject([{ id: 'e1', status: 'pending' }]);
  });

  it('does not touch the cursor when there is no property yet', async () => {
    h.tables.properties = [];
    h.sync.added = [txn('t1')];
    expect((await sync()).status).toBe(409);
    expect(cursor()).toBe('c1');
  });

  it('keeps one expense when a pending charge posts', async () => {
    h.sync.added = [txn('pend', { pending: true })];
    await sync();
    h.sync = { ...h.sync, added: [txn('post', { amount: 42, pending_transaction_id: 'pend' })], removed: [{ transaction_id: 'pend' }] };
    await sync();
    expect(h.tables.expenses).toHaveLength(1);
    expect(h.tables.expenses[0]).toMatchObject({ plaid_transaction_id: 'post', amount: 42, notes: null });
  });

  it('removes a pending charge that never posted', async () => {
    h.sync.added = [txn('pend', { pending: true })];
    await sync();
    h.sync = { ...h.sync, added: [], removed: [{ transaction_id: 'pend' }] };
    await sync();
    expect(h.tables.expenses).toHaveLength(0);
  });

  it('keeps one deposit when a pending payout posts', async () => {
    const payout = { amount: -500, name: 'AIRBNB PAYMENTS', merchant_name: 'Airbnb' };
    h.sync.added = [txn('pend', { ...payout, pending: true })];
    await sync();
    h.sync = { ...h.sync, added: [txn('post', { ...payout, pending_transaction_id: 'pend' })], removed: [{ transaction_id: 'pend' }] };
    await sync();
    expect(h.tables.revenue).toHaveLength(1);
    expect(h.tables.revenue[0].notes).toBe('Imported from Plaid (post)');
  });

  it('reports an unknown deposit instead of adding it as income', async () => {
    h.sync.added = [txn('r1', { amount: -25, name: 'HOME DEPOT REFUND', merchant_name: 'Home Depot' })];
    const { body } = await sync();
    expect(h.tables.revenue).toHaveLength(0);
    expect(body.unknownDeposits).toEqual([{ name: 'HOME DEPOT REFUND', amount: 25, date: '2026-12-10' }]);
  });

  it('lists a card payment instead of adding it as an expense', async () => {
    h.sync.added = [
      txn('c1', { amount: 900, name: 'Payment to Chase card ending in 1234', merchant_name: null }),
      txn('c2', { amount: 40 }),
    ];
    const { body } = await sync();
    expect(h.tables.expenses).toHaveLength(1);
    expect(body).toMatchObject({ added: 1, ownTransfers: [{ name: 'Payment to Chase card ending in 1234', amount: 900, date: '2026-12-10' }] });
    expect(cursor()).toBe('c2');
  });

  it('asks to reconnect instead of overwriting the saved bank token', async () => {
    h.tables.plaid_items[0].status = 'error';
    h.tables.integration_connections = [{ user_id: 'u1', provider: 'plaid', active: true, access_token: 'stored_in_plaid_items', metadata: {} }];
    expect((await sync()).status).toBe(409);
    expect(h.tables.plaid_items[0].access_token).toBe('access-x');
  });
});
