import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { extractExpensesFromReservation, type HospitableReservation } from '../integrations/hospitable';
import { extractExpenses, type HospitableConnectReservation } from '../integrations/hospitable-connect';

/** Expense categories the database accepts, from the latest check constraint. */
const sql = readFileSync('supabase/migrations/20261219_mortgage_interest_category.sql', 'utf8');
const allowed = sql.match(/check \(category in \(([^)]+)\)/)![1].match(/\w+/g)!;

const money = (amount: number, label = '') => ({ amount, formatted: '', label, category: '' });

/** $500 stay, $80 cleaning, $15 host fee: $565 before any tax. Amounts are in cents. */
const hospitable = (revenue: number, taxes: number[], accommodation: number | null = 50000) => extractExpensesFromReservation({
  id: 'r1', platform: 'airbnb', platform_id: 'HM1', arrival_date: '2026-12-01T16:00:00Z', departure_date: '2026-12-04',
  financials: {
    host: {
      ...(accommodation === null ? {} : { accommodation: money(accommodation) }),
      guest_fees: [money(8000, 'Cleaning Fee')], host_fees: [money(-1500, 'Host Service Fee')],
      taxes: taxes.map((t, i) => money(t, `Tax ${i}`)), revenue: money(revenue),
    },
  },
} as unknown as HospitableReservation, 'p1');

const connect = (payout: number, taxes: number[]) => extractExpenses({
  id: 'r1', platform: 'airbnb', platform_id: 'HM1', arrival_date: '2026-12-01', departure_date: '2026-12-04',
  financials: {
    host: {
      accommodation: money(50000), cleaning_fee: money(8000), service_fee: money(1500),
      taxes: taxes.map(t => money(t, 'Occupancy Tax')), payout: money(payout),
    },
  },
} as unknown as HospitableConnectReservation, 'p1');

describe.each([['Hospitable', hospitable], ['Hospitable Connect', connect]])('%s booking taxes', (_name, extract) => {
  it('records taxes paid out to the host as one paid expense the database accepts', () => {
    const expenses = extract(56500 + 6000, [4000, 2000]);
    expect(expenses).toEqual([{
      property_id: 'p1', category: 'taxes', description: 'Taxes — Booking HM1',
      amount: 60, date: '2026-12-01', source: 'pms_sync', status: 'paid',
    }]);
    expect(allowed).toContain(expenses[0].category);
  });

  it('leaves out taxes the payout never included, so they are not subtracted twice', () => {
    expect(extract(56500, [6000])).toEqual([]);
    expect(extract(56500 - 6000, [-6000])).toEqual([]);
  });

  it('records nothing when there is no payout or no tax', () => {
    expect(extract(0, [6000])).toEqual([]);
    expect(extract(56500, [])).toEqual([]);
  });
});

it('records nothing when the booking has no breakdown to check the payout against', () => {
  expect(hospitable(62500, [6000], null)).toEqual([]);
});
