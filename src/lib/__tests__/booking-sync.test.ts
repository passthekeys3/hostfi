import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { isCancelledStatus, saveBookings, type SyncedBooking } from '../integrations/booking-sync';

type Row = Record<string, unknown>;
let rows: Row[];
let readError: { message: string } | null;

const db = {
  from: () => {
    let op = 'select';
    let payload: Row = {};
    let range: [number, number] = [0, Infinity];
    const tests: ((r: Row) => boolean)[] = [];
    const q: Record<string, unknown> = {
      select: () => q, order: () => q,
      range: (a: number, b: number) => { range = [a, b + 1]; return q; },
      not: (c: string) => { tests.push(r => r[c] != null); return q; },
      eq: (c: string, v: unknown) => { tests.push(r => r[c] === v); return q; },
      insert: (r: Row) => { op = 'insert'; payload = r; return q; },
      update: (r: Row) => { op = 'update'; payload = r; return q; },
      delete: () => { op = 'delete'; return q; },
      then: (res: (v: unknown) => unknown) => {
        const hit = rows.filter(r => tests.every(t => t(r)));
        if (op === 'insert') rows.push({ id: `r${rows.length}`, ...payload });
        if (op === 'update') hit.forEach(r => Object.assign(r, payload));
        if (op === 'delete') rows = rows.filter(r => !hit.includes(r));
        return Promise.resolve(op === 'select' && readError ? { data: null, error: readError } : { data: hit.slice(...range), error: null }).then(res);
      },
    };
    return q;
  },
} as unknown as SupabaseClient;

const booking = (id: string, o: Row = {}): SyncedBooking => ({
  id, state: 'active',
  row: { property_id: 'p', amount: 500, platform_fee: 15, date: '2026-07-01', check_in: '2026-07-01', check_out: '2026-07-04', booking_id: id, ...o },
});
const stored = (id: string, o: Row = {}): Row => ({
  id: `row-${id}`, user_id: 'u', booking_id: id, property_id: 'p', amount: 500, check_in: '2026-07-01', check_out: '2026-07-04', notes: 'mine', ...o,
});
const save = (bookings: SyncedBooking[], o = {}) => saveBookings(db, 'u', 'booking_id', bookings, o);

beforeEach(() => { rows = []; readError = null; vi.spyOn(console, 'error').mockImplementation(() => {}); });

describe('saveBookings', () => {
  it('adds new bookings once', async () => {
    expect(await save([booking('1'), booking('1')])).toMatchObject({ imported: 1, skipped: 1 });
    expect(await save([booking('1')])).toMatchObject({ imported: 0, skipped: 1 });
    expect(rows).toHaveLength(1);
  });

  it('refreshes a booking whose dates changed', async () => {
    rows = [stored('1')];
    expect(await save([booking('1', { check_out: '2026-07-06', amount: 800 })])).toMatchObject({ updated: 1 });
    expect(rows[0]).toMatchObject({ amount: 800, check_out: '2026-07-06', notes: 'mine' });
  });

  it("keeps the host's own amount unless they ask to re-import", async () => {
    rows = [stored('1', { amount: 450 })];
    expect(await save([booking('1')])).toMatchObject({ updated: 0 });
    expect(rows[0].amount).toBe(450);
    await save([booking('1')], { overwrite: true });
    expect(rows[0].amount).toBe(500);
  });

  it('fills in an amount that was missing, and never replaces one with zero', async () => {
    rows = [stored('1', { amount: 0 }), stored('2')];
    await save([booking('1'), booking('2', { amount: 0, check_out: '2026-07-09' })]);
    expect(rows.map(r => r.amount)).toEqual([500, 500]);
  });

  it('removes cancelled bookings, and leaves ones the provider did not mention', async () => {
    rows = [stored('1'), stored('2')];
    expect(await save([{ id: '1', state: 'cancelled' }, { id: '9', state: 'cancelled' }])).toMatchObject({ removed: 1, skipped: 1 });
    expect(rows.map(r => r.booking_id)).toEqual(['2']);
  });

  it('sees existing bookings past the first 1,000', async () => {
    rows = Array.from({ length: 1500 }, (_, i) => stored(String(i)));
    expect(await save([booking('1400')])).toMatchObject({ imported: 0 });
    expect(rows).toHaveLength(1500);
  });

  it('stops instead of duplicating when existing bookings cannot be read', async () => {
    readError = { message: 'timeout' };
    await expect(save([booking('1')])).rejects.toThrow('timeout');
    expect(rows).toHaveLength(0);
  });
});

describe('isCancelledStatus', () => {
  it.each(['cancelled', 'canceled', 'Declined', 'denied', 'expired', 'not_accepted'])('%s', s => expect(isCancelledStatus(s)).toBe(true));
  it.each(['confirmed', 'accepted', 'Booked', 'active', '', undefined])('not %s', s => expect(isCancelledStatus(s)).toBe(false));
});
