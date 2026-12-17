import { describe, it, expect } from 'vitest';
import {
  MILEAGE_RATE_PERIODS,
  latestTripDate,
  mileageCsv,
  mileageDeductionByProperty,
  mileageForYear,
  formatYearMileageRate,
  mileageRateForDate,
  mileageRateForYear,
  totalMiles,
  tripMiles,
  validateMileageInput,
} from '../mileage';
import type { MileageTrip } from '../types';

const PROPERTY = '11111111-1111-4111-8111-111111111111';

const trip = (over: Partial<MileageTrip> = {}): MileageTrip => ({
  id: 't1', user_id: 'u', property_id: 'p1', trip_date: '2025-03-01', purpose: 'Turnover', start_location: null,
  end_location: null, miles: 10, round_trip: false, created_at: '', updated_at: '', ...over,
});

describe('mileageRateForDate', () => {
  it('uses the rate in effect on the trip date, including the 2026 mid-year change', () => {
    expect(mileageRateForDate('2025-06-30')).toEqual({ rate: 0.70, estimated: false });
    expect(mileageRateForDate('2026-01-01')).toEqual({ rate: 0.725, estimated: false });
    expect(mileageRateForDate('2026-06-30')).toEqual({ rate: 0.725, estimated: false });
    expect(mileageRateForDate('2026-07-01')).toEqual({ rate: 0.76, estimated: false });
    expect(mileageRateForDate('2026-12-31')).toEqual({ rate: 0.76, estimated: false });
  });

  it('flags a date in a year with no rate and uses the latest known rate', () => {
    expect(mileageRateForDate('2027-03-01')).toEqual({ rate: 0.76, estimated: true });
    expect(mileageRateForDate('2023-12-31').estimated).toBe(true);
  });

  it('keeps the periods sorted', () => {
    const froms = MILEAGE_RATE_PERIODS.map(p => p.from);
    expect([...froms].sort()).toEqual(froms);
  });
});

describe('mileageRateForYear', () => {
  it('returns the IRS rate for single-rate years', () => {
    expect(mileageRateForYear(2024)).toMatchObject({ rate: 0.67, estimated: false, rateYear: 2024 });
    expect(mileageRateForYear(2025)).toMatchObject({ rate: 0.70, estimated: false });
    expect(mileageRateForYear(2025).segments).toEqual([{ from: '2025-01-01', to: '2025-12-31', rate: 0.70 }]);
  });

  it('lists both 2026 rates with their dates', () => {
    const r = mileageRateForYear(2026);
    expect(r).toMatchObject({ rate: 0.76, estimated: false, rateYear: 2026 });
    expect(r.segments).toEqual([
      { from: '2026-01-01', to: '2026-06-30', rate: 0.725 },
      { from: '2026-07-01', to: '2026-12-31', rate: 0.76 },
    ]);
    expect(formatYearMileageRate(r)).toBe('72.5\u00A2/mi Jan\u2013Jun, 76\u00A2/mi Jul\u2013Dec 2026');
    expect(formatYearMileageRate(mileageRateForYear(2025))).toBe('$0.70/mile');
  });

  it('uses the latest known rate and flags it for a year without one', () => {
    const r = mileageRateForYear(2027);
    expect(r).toMatchObject({ year: 2027, rate: 0.76, estimated: true, rateYear: 2026 });
    expect(mileageRateForYear(2023).estimated).toBe(true);
  });
});

describe('miles', () => {
  it('doubles a round trip', () => {
    expect(tripMiles({ miles: 12.5, round_trip: false })).toBe(12.5);
    expect(tripMiles({ miles: 12.5, round_trip: true })).toBe(25);
    expect(totalMiles([trip({ miles: 10 }), trip({ miles: 4.3, round_trip: true })])).toBe(18.6);
  });

  it('copes with numeric strings from the database', () => {
    expect(tripMiles({ miles: '7.5' as unknown as number, round_trip: true })).toBe(15);
  });
});

describe('mileageForYear', () => {
  it('computes the deduction per property for the tax year', () => {
    const s = mileageForYear([
      trip({ id: 'a', miles: 100 }),
      trip({ id: 'b', miles: 50, round_trip: true }),
      trip({ id: 'c', property_id: 'p2', miles: 10 }),
      trip({ id: 'old', trip_date: '2024-12-31', miles: 999 }),
    ], 2025);
    expect(s.byProperty.p1).toMatchObject({ trips: 2, miles: 200, deduction: 140 });
    expect(s.byProperty.p2).toMatchObject({ miles: 10, deduction: 7 });
    expect(s.totalDeduction).toBe(147);
    expect(mileageDeductionByProperty([trip({ miles: 100 })], 2024)).toEqual({});
  });

  it('applies each year\'s own rate', () => {
    const trips = [trip({ trip_date: '2024-05-01', miles: 100 }), trip({ id: 'x', trip_date: '2026-05-01', miles: 100 })];
    expect(mileageDeductionByProperty(trips, 2024).p1).toBe(67);
    expect(mileageDeductionByProperty(trips, 2026).p1).toBe(72.5);
  });

  it('deducts a June 30, 2026 trip at 0.725 and a July 1, 2026 trip at 0.76', () => {
    expect(mileageDeductionByProperty([trip({ trip_date: '2026-06-30', miles: 100 })], 2026).p1).toBe(72.5);
    expect(mileageDeductionByProperty([trip({ trip_date: '2026-07-01', miles: 100 })], 2026).p1).toBe(76);
  });

  it('sums a 2026 year with trips on both sides of the change', () => {
    const s = mileageForYear([
      trip({ id: 'a', trip_date: '2026-03-10', miles: 100 }),
      trip({ id: 'b', trip_date: '2026-06-30', miles: 40, round_trip: true }),
      trip({ id: 'c', trip_date: '2026-07-01', miles: 100 }),
      trip({ id: 'd', trip_date: '2026-11-02', miles: 25, round_trip: true }),
      trip({ id: 'e', trip_date: '2026-09-01', property_id: null, miles: 500 }),
    ], 2026);
    // 180 mi at 0.725 = 130.50, 150 mi at 0.76 = 114.00
    expect(s.byProperty.p1).toMatchObject({ trips: 4, miles: 330, deduction: 244.5 });
    expect(s.totalDeduction).toBe(244.5);
    expect(s.unassigned).toEqual({ trips: 1, miles: 500 });
  });

  it('shows trips without a property as unassigned and does not deduct them', () => {
    const s = mileageForYear([trip({ property_id: null, miles: 30, round_trip: true }), trip({ id: 'b', miles: 10 })], 2025);
    expect(s.unassigned).toEqual({ trips: 1, miles: 60 });
    expect(Object.keys(s.byProperty)).toEqual(['p1']);
    expect(s.totalDeduction).toBe(7);
    expect(s.totalMiles).toBe(70);
  });

  it('flags an estimated rate', () => {
    const s = mileageForYear([trip({ trip_date: '2027-01-05', miles: 100 })], 2027);
    expect(s.rate.estimated).toBe(true);
    expect(s.totalDeduction).toBe(76);
  });
});

describe('mileageCsv rate per row', () => {
  it('uses each trip own rate in 2026', () => {
    const csv = mileageCsv(
      [trip({ id: 'a', trip_date: '2026-06-30', miles: 100 }), trip({ id: 'b', trip_date: '2026-07-01', miles: 100 })],
      { p1: 'Beach house' },
      2026
    );
    const lines = csv.split('\n');
    expect(lines[1]).toContain('"0.725"');
    expect(lines[1].endsWith('"72.50"')).toBe(true);
    expect(lines[2]).toContain('"0.760"');
    expect(lines[2].endsWith('"76.00"')).toBe(true);
  });

  it('marks an estimated year per row', () => {
    const csv = mileageCsv([trip({ trip_date: '2027-02-01', miles: 100 })], { p1: 'x' }, 2027);
    expect(csv.split('\n')[1]).toContain('Estimated: 2026 rate used');
  });
});

describe('validateMileageInput', () => {
  const valid = { property_id: PROPERTY, trip_date: '2025-03-01', purpose: ' Supply run ', miles: 12.34 };

  it('normalizes a valid trip', () => {
    const r = validateMileageInput(valid, true, '2025-12-31');
    expect(r).toEqual({
      ok: true,
      value: { property_id: PROPERTY, trip_date: '2025-03-01', purpose: 'Supply run', start_location: null, end_location: null, miles: 12.3, round_trip: false },
    });
  });

  it('allows no property', () => {
    expect(validateMileageInput({ ...valid, property_id: null }, false, '2025-12-31').ok).toBe(true);
  });

  it('rejects a property that is not the user\'s', () => {
    expect(validateMileageInput(valid, false, '2025-12-31').ok).toBe(false);
  });

  it('rejects bad miles, purpose and dates', () => {
    const bad = (over: Record<string, unknown>) => validateMileageInput({ ...valid, ...over }, true, '2025-12-31').ok;
    expect(bad({ miles: 0 })).toBe(false);
    expect(bad({ miles: 0.04 })).toBe(false);
    expect(bad({ miles: -3 })).toBe(false);
    expect(bad({ miles: 2000.1 })).toBe(false);
    expect(bad({ miles: 2000 })).toBe(true);
    expect(bad({ miles: '5' })).toBe(false);
    expect(bad({ purpose: '  ' })).toBe(false);
    expect(bad({ trip_date: '2025-02-30' })).toBe(false);
    expect(bad({ trip_date: '2026-01-01' })).toBe(false);
    expect(bad({ round_trip: 'yes' })).toBe(false);
  });

  it('allows up to UTC today + 1 and no later', () => {
    const now = new Date('2025-06-10T12:00:00Z');
    expect(latestTripDate(now)).toBe('2025-06-11');
    expect(validateMileageInput({ ...valid, trip_date: '2025-06-11' }, true, latestTripDate(now)).ok).toBe(true);
    expect(validateMileageInput({ ...valid, trip_date: '2025-06-12' }, true, latestTripDate(now)).ok).toBe(false);
  });
});

describe('mileageCsv', () => {
  it('lists trips with deduction, marks unassigned, and guards formulas', () => {
    const csv = mileageCsv(
      [trip({ miles: 100, purpose: '=cmd()' }), trip({ id: 'u', property_id: null, miles: 5 })],
      { p1: 'Beach house' },
      2025
    );
    const lines = csv.split('\n');
    expect(lines[0]).toContain('Deduction');
    expect(lines).toHaveLength(3);
    expect(csv).toContain('"Beach house"');
    expect(csv).toContain('"\'=cmd()"');
    expect(csv).toContain('Unassigned (not deducted)');
    expect(lines[1].endsWith('"70.00"')).toBe(true);
    expect(lines[2].endsWith('"0.00"')).toBe(true);
  });
});
