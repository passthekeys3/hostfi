import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const h = vi.hoisted(() => ({
  allowance: { plan: 'pro', subscriptionId: 'sub_1', included: 10, max: 12, billable: true } as Record<string, unknown>,
  reconcile: vi.fn(),
  inserted: [] as Record<string, unknown>[],
  existingProps: [] as Record<string, unknown>[],
  propertyCount: 10,
  listings: [] as { id: number; name: string }[],
}));

vi.mock('@/lib/integrations/pms-route-helpers', () => ({
  getServiceClient: () => makeDb(),
  resolveSyncUserId: async () => ({ userId: 'u1' }),
  loadPmsCredentials: async () => ({ rawCreds: { account_id: 'a', api_key: 'k' } }),
  getUserPropertyAllowance: async () => h.allowance,
  reconcileBillingAfterPmsImport: h.reconcile,
  markPmsSynced: async () => {},
}));
vi.mock('@/lib/integrations/hostaway', () => ({
  getHostawayToken: async () => 'tok',
  getListings: async () => ({ listings: h.listings }),
  getReservations: async () => ({ reservations: [] }),
  mapListingToProperty: (l: { id: number; name: string }) => ({
    name: l.name, address_line1: null, city: null, state: null, zip: null, status: 'active', hostaway_listing_id: String(l.id),
  }),
  mapReservationToRevenue: () => ({}),
}));

import { POST } from '../integrations/hostaway/sync/route';

function makeDb() {
  return {
    from() {
      const ctx = { op: 'select', head: false };
      const chain: Record<string, unknown> = {
        select: (_c?: string, opts?: { head?: boolean }) => {
          ctx.head = Boolean(opts?.head);
          return chain;
        },
        insert: (row: Record<string, unknown>) => {
          ctx.op = 'insert';
          h.inserted.push(row);
          h.propertyCount++;
          return chain;
        },
        update: () => chain,
        eq: () => chain,
        not: () => chain,
        then: (res: (v: unknown) => unknown) =>
          Promise.resolve(
            ctx.op === 'insert' ? { error: null } : ctx.head ? { count: h.propertyCount } : { data: h.existingProps }
          ).then(res),
      };
      return chain;
    },
  };
}

function sync() {
  return POST(
    new NextRequest('https://hostfi.ai/api/integrations/hostaway/sync', {
      method: 'POST',
      body: JSON.stringify({ type: 'listings' }),
    })
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  h.inserted = [];
  h.existingProps = [];
  h.propertyCount = 10;
  h.allowance = { plan: 'pro', subscriptionId: 'sub_1', included: 10, max: 12, billable: true };
  h.listings = [1, 2, 3, 4].map((id) => ({ id, name: `L${id}` }));
});

describe('hostaway sync property allowance', () => {
  it('imports up to allowance.max (above the included count), reports the rest as skipped, and reconciles once', async () => {
    const res = await sync();
    const body = await res.json();

    expect(h.inserted).toHaveLength(2);
    expect(body.results.listings).toMatchObject({ imported: 2, skipped: 2 });
    expect(body.results.limitReached).toBe(true);
    expect(h.reconcile).toHaveBeenCalledTimes(1);
    expect(h.reconcile).toHaveBeenCalledWith(expect.anything(), 'u1', h.allowance, 2);
  });

  it('hard-caps accounts that cannot be billed at the included count', async () => {
    h.allowance = { plan: 'free', subscriptionId: null, included: 3, max: 3, billable: false };
    h.propertyCount = 3;

    const body = await (await sync()).json();

    expect(h.inserted).toHaveLength(0);
    expect(body.results.listings).toMatchObject({ imported: 0, skipped: 4 });
    expect(h.reconcile).toHaveBeenCalledWith(expect.anything(), 'u1', h.allowance, 0);
  });
});
