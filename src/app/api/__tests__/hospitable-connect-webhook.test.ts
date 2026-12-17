import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const h = vi.hoisted(() => ({
  insert: vi.fn(),
  db: null as unknown,
}));

vi.mock('@/lib/integrations/pms-route-helpers', () => ({ getServiceClient: () => h.db }));
vi.mock('@/lib/property-billing', () => ({ insertPropertyWithBilling: h.insert }));

import { POST } from '../integrations/hospitable-connect/webhook/route';

interface State {
  existing: { id: string } | null;
  upserts: Record<string, unknown>[];
}

function makeDb(state: State) {
  return {
    from(table: string) {
      const ctx = { op: 'select' };
      const chain: Record<string, unknown> = {
        select: () => chain,
        upsert: (row: Record<string, unknown>) => {
          ctx.op = 'upsert';
          if (table === 'properties') state.upserts.push(row);
          return chain;
        },
        update: () => chain,
        eq: () => chain,
        filter: () => chain,
        single: () => Promise.resolve({ data: { user_id: 'u1' } }),
        maybeSingle: () => Promise.resolve({ data: table === 'properties' ? state.existing : null }),
        then: (res: (v: unknown) => unknown) => Promise.resolve({ data: null, error: null }).then(res),
      };
      return chain;
    },
  };
}

function send(event: string, data: Record<string, unknown>) {
  return POST(
    new NextRequest('https://hostfi.ai/api/integrations/hospitable-connect/webhook', {
      method: 'POST',
      body: JSON.stringify({ event, data: { customer_id: 'c1', ...data } }),
    })
  );
}

let state: State;

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'info').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  delete process.env.HOSPITABLE_CONNECT_WEBHOOK_SECRET;
  state = { existing: null, upserts: [] };
  h.db = makeDb(state);
  h.insert.mockResolvedValue({ status: 'inserted', allowance: { max: 10 } });
});

describe('hospitable-connect webhook: property events', () => {
  it('updates an existing property without going through allowance or billing', async () => {
    state.existing = { id: 'p1' };
    const res = await send('property.updated', { id: 'hp1', name: 'Beach House', address: '1 Main' });
    expect(res.status).toBe(200);
    expect(h.insert).not.toHaveBeenCalled();
    expect(state.upserts).toHaveLength(1);
    expect(state.upserts[0]).toMatchObject({ user_id: 'u1', hospitable_property_id: 'hp1', name: 'Beach House' });
  });

  it('inserts a new property through insertPropertyWithBilling without rollback', async () => {
    const res = await send('property.created', { id: 'hp2', name: 'Cabin', address: '2 Lake' });
    expect(res.status).toBe(200);
    expect(state.upserts).toHaveLength(0);
    expect(h.insert).toHaveBeenCalledTimes(1);
    const [, userId, row, options] = h.insert.mock.calls[0];
    expect(userId).toBe('u1');
    expect(row).toMatchObject({
      hospitable_property_id: 'hp2',
      name: 'Cabin',
      address: '2 Lake',
      source: 'hospitable_connect',
      active: true,
    });
    expect(options).toEqual({ rollbackOnBillingFailure: false });
  });

  it('skips with a log line when the allowance is reached', async () => {
    h.insert.mockResolvedValue({ status: 'limit', allowance: { max: 3 } });
    const res = await send('property.created', { id: 'hp3', name: 'Loft' });
    expect(res.status).toBe(200);
    expect(state.upserts).toHaveLength(0);
    expect(console.warn).toHaveBeenCalledWith(
      expect.stringContaining('property limit reached'),
      expect.objectContaining({ propertyId: 'hp3', max: 3 })
    );
  });
});
