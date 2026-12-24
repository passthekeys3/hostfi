import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const h = vi.hoisted(() => ({
  insert: vi.fn(),
  reconcile: vi.fn(),
  db: null as unknown,
}));

vi.mock('@/lib/integrations/pms-route-helpers', () => ({ getServiceClient: () => h.db }));
vi.mock('@/lib/property-billing', () => ({ insertPropertyWithBilling: h.insert, reconcileBillingBestEffort: h.reconcile }));

import { POST } from '../integrations/hospitable-connect/webhook/route';

interface Op {
  table: string;
  op: 'select' | 'insert' | 'update' | 'delete';
  row?: Record<string, unknown>;
  filters: [string, unknown][];
}

interface State {
  connection: { user_id: string } | null;
  property: { id: string; status?: string } | null;
  revenue: { id: string } | null;
  ops: Op[];
}

function makeDb(state: State) {
  return {
    from(table: string) {
      const op: Op = { table, op: 'select', filters: [] };
      state.ops.push(op);
      const result = () => {
        if (op.op !== 'select') return { data: null, error: null };
        if (table === 'integration_connections') return { data: state.connection, error: null };
        if (table === 'properties') return { data: state.property, error: null };
        if (table === 'revenue') return { data: state.revenue, error: null };
        return { data: null, error: null };
      };
      const chain: Record<string, unknown> = {
        select: () => chain,
        insert: (row: Record<string, unknown>) => { op.op = 'insert'; op.row = row; return chain; },
        update: (row: Record<string, unknown>) => { op.op = 'update'; op.row = row; return chain; },
        delete: () => { op.op = 'delete'; return chain; },
        eq: (col: string, val: unknown) => { op.filters.push([col, val]); return chain; },
        filter: (col: string, _o: string, val: unknown) => { op.filters.push([col, val]); return chain; },
        single: () => Promise.resolve(result()),
        maybeSingle: () => Promise.resolve(result()),
        then: (res: (v: unknown) => unknown) => Promise.resolve(result()).then(res),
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

const writes = (s: State, table: string) => s.ops.filter(o => o.table === table && o.op !== 'select');

let state: State;

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'info').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  delete process.env.HOSPITABLE_CONNECT_WEBHOOK_SECRET;
  state = { connection: { user_id: 'u1' }, property: null, revenue: null, ops: [] };
  h.db = makeDb(state);
  h.insert.mockResolvedValue({ status: 'inserted', allowance: { max: 10 } });
});

const LISTING = {
  id: 'L1',
  public_name: 'Cabin',
  address: { street: '2 Lake Rd', city: 'Tahoe', state: 'CA', zipcode: '96150' },
  bedrooms: 2,
  bathrooms: 1,
};

describe('hospitable-connect webhook: property events', () => {
  it('inserts a new listing with real property columns, through insertPropertyWithBilling', async () => {
    const res = await send('property.created', LISTING);
    expect(res.status).toBe(200);
    expect(h.insert).toHaveBeenCalledTimes(1);
    const [, userId, row, options] = h.insert.mock.calls[0];
    expect(userId).toBe('u1');
    expect(row).toEqual({
      name: 'Cabin',
      address_line1: '2 Lake Rd',
      city: 'Tahoe',
      state: 'CA',
      zip: '96150',
      property_type: 'str',
      bedrooms: 2,
      bathrooms: 1,
      status: 'active',
      hospitable_connect_listing_id: 'L1',
    });
    expect(row).not.toHaveProperty('address');
    expect(row).not.toHaveProperty('source');
    expect(row).not.toHaveProperty('active');
    expect(options).toEqual({ rollbackOnBillingFailure: false });
  });

  it('matches existing listings on hospitable_connect_listing_id, the column the sync uses', async () => {
    state.property = { id: 'p1' };
    await send('property.updated', LISTING);
    const lookup = state.ops.find(o => o.table === 'properties' && o.op === 'select');
    expect(lookup?.filters).toContainEqual(['hospitable_connect_listing_id', 'L1']);
    expect(h.insert).not.toHaveBeenCalled();
    const [update] = writes(state, 'properties');
    expect(update.op).toBe('update');
    expect(update.filters).toEqual([['id', 'p1']]);
    expect(update.row).toEqual({
      status: 'active',
      name: 'Cabin',
      address_line1: '2 Lake Rd',
      city: 'Tahoe',
      state: 'CA',
      zip: '96150',
    });
  });

  it('does not overwrite fields a partial update leaves out', async () => {
    state.property = { id: 'p1' };
    await send('property.updated', { id: 'L1', bedrooms: 3 });
    const [update] = writes(state, 'properties');
    expect(update.row).toEqual({ status: 'active' });
  });

  it('marks a deleted listing inactive instead of deleting it', async () => {
    await send('property.deleted', { id: 'L1' });
    const [update] = writes(state, 'properties');
    expect(update.op).toBe('update');
    expect(update.row).toEqual({ status: 'inactive' });
    expect(update.filters).toContainEqual(['hospitable_connect_listing_id', 'L1']);
    expect(h.insert).not.toHaveBeenCalled();
    // Inactive properties are not billed, so the extra-property charge is brought back in line.
    expect(h.reconcile).toHaveBeenCalledTimes(1);
  });

  it('re-bills an inactive property when its listing is live again', async () => {
    state.property = { id: 'p1', status: 'inactive' };
    await send('property.updated', LISTING);
    const [update] = writes(state, 'properties');
    expect(update.row).toMatchObject({ status: 'active' });
    expect(h.reconcile).toHaveBeenCalledTimes(1);
  });

  it('leaves billing alone when an active property is refreshed', async () => {
    state.property = { id: 'p1', status: 'active' };
    await send('property.updated', LISTING);
    expect(h.reconcile).not.toHaveBeenCalled();
  });

  it('skips with a log line when the allowance is reached', async () => {
    h.insert.mockResolvedValue({ status: 'limit', allowance: { max: 3 } });
    const res = await send('property.created', { ...LISTING, id: 'L3' });
    expect(res.status).toBe(200);
    expect(console.warn).toHaveBeenCalledWith(
      expect.stringContaining('property limit reached'),
      expect.objectContaining({ listingId: 'L3', max: 3 })
    );
  });

  it('does nothing for a customer with no active connection', async () => {
    state.connection = null;
    await send('property.created', LISTING);
    expect(h.insert).not.toHaveBeenCalled();
    expect(writes(state, 'properties')).toHaveLength(0);
  });
});

const RESERVATION = {
  id: 'R1',
  platform: 'airbnb',
  platform_id: 'HM123',
  arrival_date: '2026-12-20T15:00:00Z',
  departure_date: '2026-12-23T11:00:00Z',
  listing_id: 'L1',
  guest: { platform: 'airbnb', platform_id: 'g', first_name: 'Ana', last_name: 'Diaz' },
  financials: { host: { payout: { amount: 45000 }, service_fee: { amount: 1350 } } },
};

describe('hospitable-connect webhook: reservation events', () => {
  it('inserts revenue with the sync mapping for a new booking on an imported listing', async () => {
    state.property = { id: 'p1' };
    await send('reservation.created', RESERVATION);
    const [insert] = writes(state, 'revenue');
    expect(insert.op).toBe('insert');
    expect(insert.row).toMatchObject({
      user_id: 'u1',
      property_id: 'p1',
      platform: 'airbnb',
      source: 'api_sync',
      amount: 463.5,
      platform_fee: 13.5,
      payout_amount: 450,
      check_in: '2026-12-20',
      check_out: '2026-12-23',
      nights: 3,
      guest_name: 'Ana Diaz',
      confirmation_code: 'HM123',
      hospitable_connect_reservation_id: 'R1',
    });
    expect(insert.row).not.toHaveProperty('booking_id');
    expect(insert.row).not.toHaveProperty('status');
  });

  it('updates an existing booking matched on hospitable_connect_reservation_id', async () => {
    state.property = { id: 'p1' };
    state.revenue = { id: 'rev1' };
    await send('reservation.updated', RESERVATION);
    const [update] = writes(state, 'revenue');
    expect(update.op).toBe('update');
    expect(update.filters).toEqual([['id', 'rev1']]);
    expect(update.row).toMatchObject({ amount: 463.5, payout_amount: 450, check_in: '2026-12-20', guest_name: 'Ana Diaz' });
  });

  it('never zeroes the amount when an update has no financials', async () => {
    state.property = { id: 'p1' };
    state.revenue = { id: 'rev1' };
    await send('reservation.updated', { id: 'R1', listing_id: 'L1', arrival_date: '2026-12-21', departure_date: '2026-12-23' });
    const [update] = writes(state, 'revenue');
    expect(update.row).not.toHaveProperty('amount');
    expect(update.row).not.toHaveProperty('payout_amount');
    expect(update.row).toMatchObject({ check_in: '2026-12-21' });
  });

  it('leaves a new booking without payout for the next sync', async () => {
    state.property = { id: 'p1' };
    await send('reservation.created', { id: 'R2', listing_id: 'L1', arrival_date: '2026-12-21' });
    expect(writes(state, 'revenue')).toHaveLength(0);
  });

  it('removes revenue for a cancelled booking', async () => {
    await send('reservation.cancelled', { id: 'R1' });
    const [del] = writes(state, 'revenue');
    expect(del.op).toBe('delete');
    expect(del.filters).toContainEqual(['hospitable_connect_reservation_id', 'R1']);
  });

  it('records taxes paid out to the host, and removes them when the booking is cancelled', async () => {
    state.property = { id: 'p1' };
    await send('reservation.created', {
      ...RESERVATION,
      financials: { host: { accommodation: { amount: 46350 }, service_fee: { amount: 1350 }, taxes: [{ amount: 5000, label: 'Tax' }], payout: { amount: 50000 } } },
    });
    const [insert] = writes(state, 'expenses');
    expect(insert.row).toMatchObject({ user_id: 'u1', category: 'taxes', amount: 50, description: 'Taxes — Booking HM123', status: 'paid' });

    await send('reservation.cancelled', { id: 'R1', platform_id: 'HM123' });
    const removal = writes(state, 'expenses')[1];
    expect(removal.op).toBe('delete');
    expect(removal.filters).toEqual([['user_id', 'u1'], ['source', 'pms_sync'], ['description', 'Taxes — Booking HM123']]);
  });

  it('ignores bookings on listings HostFi has not imported', async () => {
    state.property = null;
    await send('reservation.created', RESERVATION);
    expect(writes(state, 'revenue')).toHaveLength(0);
  });
});
