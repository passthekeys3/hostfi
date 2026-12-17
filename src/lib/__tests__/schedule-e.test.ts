import { describe, it, expect } from 'vitest';
import { buildScheduleESummaries, isRevenueInYear, selectLineThreeRevenue } from '../schedule-e';
import type { DepreciationAsset, Expense, Property } from '../types';

const prop = (id: string, type: Property['property_type'] = 'str'): Property => ({
  id, user_id: 'u', name: `Prop ${id}`, address_line1: '1 Main', city: 'Austin', state: 'TX', zip: '78701',
  property_type: type, bedrooms: 1, bathrooms: 1, created_at: '', updated_at: '',
});

const exp = (over: Partial<Expense>): Expense => ({
  id: 'e1', user_id: 'u', property_id: 'p1', category: 'cleaning', description: null, vendor: null, amount: 100,
  date: '2025-03-01', frequency: 'one-time', is_recurring: false, recurring_expense_id: null, source: 'manual',
  status: 'paid', payment_method: null, notes: null, receipt_url: null, utility_account_id: null,
  billing_period_start: null, billing_period_end: null, due_date: null, raw_email_id: null, confidence_score: null,
  created_at: '', updated_at: '', paid_at: null, ...over,
});

const asset = (over: Partial<DepreciationAsset> = {}): DepreciationAsset => ({
  id: 'a1', user_id: 'u', property_id: 'p1', expense_id: null, name: 'Sofa', asset_class: 'furniture_appliances',
  cost_basis: 10000, land_value: 0, placed_in_service: '2025-01-15', recovery_years: 5, bonus: false,
  disposed_on: null, notes: null, created_at: '', updated_at: '', ...over,
});

const base = { properties: [prop('p1'), prop('p2'), prop('home', 'primary')], expenses: [] as Expense[], revenue: [], assets: [] as DepreciationAsset[], year: 2025 };

describe('buildScheduleESummaries', () => {
  it('excludes primary residences and splits empty properties', () => {
    const r = buildScheduleESummaries({ ...base, expenses: [exp({ property_id: 'p1' }), exp({ id: 'e2', property_id: 'home' })] });
    expect(r.propertySummaries.map(s => s.property.id)).toEqual(['p1']);
    expect(r.emptyProperties.map(s => s.property.id)).toEqual(['p2']);
  });

  it('ignores expenses outside the year', () => {
    const r = buildScheduleESummaries({ ...base, expenses: [exp({ date: '2024-12-31' })] });
    expect(r.propertySummaries).toHaveLength(0);
    expect(r.totalDeductions).toBe(0);
  });

  it('injects line 3 from payout_amount, falling back to amount, using check_in || payout_date || date', () => {
    const r = buildScheduleESummaries({
      ...base,
      expenses: [exp({})],
      revenue: [
        { property_id: 'p1', amount: 1000, payout_amount: 900, check_in: '2025-05-01' },
        { property_id: 'p1', amount: 500, payout_amount: 0, payout_date: '2025-06-01' },
        { property_id: 'p1', amount: 300, date: '2025-07-01' },
        { property_id: 'p1', amount: 999, check_in: '2024-12-30', payout_date: '2025-01-02' },
      ],
    });
    expect(r.revenueByProperty.p1.map(x => x.payout_amount)).toEqual([900, 500, 300]);
    const line3 = r.propertySummaries[0].lineItems.find(l => l.line === 3);
    expect(line3?.amount).toBe(1700);
  });

  it('puts depreciation on line 18 and counts it in deductions', () => {
    const r = buildScheduleESummaries({ ...base, assets: [asset()] });
    expect(r.depreciationYear.byProperty.p1).toBeGreaterThan(0);
    expect(r.propertySummaries[0].lineItems.find(l => l.line === 18)?.amount).toBe(r.depreciationYear.byProperty.p1);
    expect(r.totalDeductions).toBe(r.depreciationYear.byProperty.p1);
  });

  it('skips improvements linked to an asset and reports unlinked large ones', () => {
    const r = buildScheduleESummaries({
      ...base,
      expenses: [
        exp({ id: 'imp1', category: 'improvement', amount: 5000 }),
        exp({ id: 'imp2', category: 'improvement', amount: 4000 }),
      ],
      assets: [asset({ expense_id: 'imp1', asset_class: 'improvement', recovery_years: 27.5 })],
    });
    expect(r.propertySummaries[0].needsAssetExpenses.map(e => e.id)).toEqual(['imp2']);
    expect(r.totalNeedsAsset).toBe(4000);
    expect(r.insights.some(i => i.message.includes('not deducted yet'))).toBe(true);
  });
});

describe('isRevenueInYear', () => {
  it('uses check-in first', () => {
    expect(isRevenueInYear({ check_in: '2025-01-01', date: '2024-01-01' }, 2025)).toBe(true);
    expect(isRevenueInYear({}, 2025)).toBe(false);
  });
});

describe('line 3 with bank deposits', () => {
  const booking = (over = {}) => ({ property_id: 'p1', amount: 1000, payout_amount: 900, check_in: '2025-05-01', ...over });
  const deposit = (over = {}) => ({ property_id: 'p1', amount: 600, date: '2025-05-05', notes: 'Imported from Plaid: payout', ...over });
  const run = (revenue: Array<Record<string, unknown>>, year = 2025) =>
    buildScheduleESummaries({ ...base, year, revenue: revenue as never, expenses: [exp({ property_id: 'p1', date: `${year}-03-01` })] });
  const rents = (r: ReturnType<typeof run>) => r.propertySummaries[0].lineItems.find(l => l.line === 3)?.amount;

  it('leaves out deposits when the property has bookings that year', () => {
    const r = run([booking(), deposit(), deposit({ amount: 600, date: '2025-06-05' })]);
    expect(rents(r)).toBe(900);
    expect(r.revenueByProperty.p1).toEqual([{ payout_amount: 900 }]);
    expect(r.excludedDeposits.p1).toEqual({ count: 2, total: 1200 });
  });

  it('counts deposits when the property has no bookings', () => {
    const r = run([deposit(), deposit({ amount: 400, date: '2025-06-05' })]);
    expect(rents(r)).toBe(1000);
    expect(r.excludedDeposits).toEqual({});
  });

  it('decides per year', () => {
    const revenue = [booking(), deposit({ date: '2026-02-01', amount: 700 })];
    expect(rents(run(revenue, 2025))).toBe(900);
    expect(rents(run(revenue, 2026))).toBe(700);
    expect(run(revenue, 2026).excludedDeposits).toEqual({});
  });

  it('decides per property', () => {
    const sel = selectLineThreeRevenue([booking(), deposit(), deposit({ property_id: 'p2' })], 2025);
    expect(sel.used.p1).toHaveLength(1);
    expect(sel.used.p2).toHaveLength(1);
    expect(Object.keys(sel.excluded)).toEqual(['p1']);
  });

  it('adds an insight explaining the exclusion', () => {
    const r = run([booking(), deposit(), deposit({ date: '2025-06-05' })]);
    expect(r.insights).toContainEqual({
      type: 'info',
      message: 'Left out 2 bank deposits ($1,200.00) from rents for Prop p1: bookings for 2025 are already counted, so the deposits would count the same income twice.',
    });
    expect(run([booking()]).insights.some(i => i.message.startsWith('Left out'))).toBe(false);
  });

  describe('mileage', () => {
    const trip = (over: Record<string, unknown> = {}) => ({ property_id: 'p1' as string | null, trip_date: '2025-03-01', miles: 100, round_trip: false, ...over });

    it('is identical to before when there are no trips', () => {
      const withoutTrips = buildScheduleESummaries({ ...base, expenses: [exp({})] });
      const emptyTrips = buildScheduleESummaries({ ...base, expenses: [exp({})], trips: [] });
      expect(emptyTrips.propertySummaries).toEqual(withoutTrips.propertySummaries);
      expect(emptyTrips.insights).toEqual(withoutTrips.insights);
      expect(withoutTrips.propertySummaries[0].lineItems.some(l => l.line === 6)).toBe(false);
    });

    it('adds the mileage deduction to line 6 and to total deductions', () => {
      const r = buildScheduleESummaries({ ...base, expenses: [exp({})], trips: [trip(), trip({ miles: 50, round_trip: true })] });
      const s = r.propertySummaries[0];
      expect(s.lineItems.find(l => l.line === 6)?.amount).toBe(140);
      expect(s.totalDeductions).toBe(240);
      expect(r.totalDeductions).toBe(240);
      expect(s.lineItems.map(l => l.line)).toEqual([...s.lineItems.map(l => l.line)].sort((a, b) => a - b));
      expect(s.missingCategories).not.toContain('auto/travel');
    });

    it('makes a property with only mileage appear on Schedule E', () => {
      const r = buildScheduleESummaries({ ...base, trips: [trip({ property_id: 'p2' })] });
      expect(r.propertySummaries.map(s => s.property.id)).toEqual(['p2']);
    });

    it('ignores other years and does not deduct unassigned trips', () => {
      const r = buildScheduleESummaries({
        ...base,
        expenses: [exp({})],
        trips: [trip({ trip_date: '2024-03-01' }), trip({ property_id: null, miles: 40 })],
      });
      expect(r.propertySummaries[0].lineItems.some(l => l.line === 6)).toBe(false);
      expect(r.mileage.unassigned).toEqual({ trips: 1, miles: 40 });
      expect(r.insights.some(i => i.message.includes('have no property'))).toBe(true);
    });

    it('does not deduct mileage on a primary residence', () => {
      const r = buildScheduleESummaries({ ...base, expenses: [exp({})], trips: [trip({ property_id: 'home' })] });
      expect(r.totalDeductions).toBe(100);
      expect(r.insights.some(i => i.message.includes('primary residence'))).toBe(true);
    });

    it('shows both rates for 2026 and deducts each trip at its own rate', () => {
      const r = buildScheduleESummaries({
        ...base,
        year: 2026,
        trips: [trip({ trip_date: '2026-06-30' }), trip({ trip_date: '2026-07-01' })],
      });
      expect(r.mileage.totalDeduction).toBe(148.5);
      const insight = r.insights.find(i => i.message.includes('standard mileage rate'));
      expect(insight?.message).toContain('72.5\u00A2/mi Jan\u2013Jun, 76\u00A2/mi Jul\u2013Dec 2026');
    });

    it('shows the standard-rate insight, and flags an estimated rate', () => {
      const r = buildScheduleESummaries({ ...base, trips: [trip()] });
      const insight = r.insights.find(i => i.message.includes('standard mileage rate'));
      expect(insight?.message).toContain("can't be combined with actual car expenses");
      expect(insight?.message).toContain('$0.70/mile');
      expect(r.insights.some(i => i.type === 'warning' && i.message.includes('no IRS standard mileage rate'))).toBe(false);
      const future = buildScheduleESummaries({ ...base, year: 2027, trips: [trip({ trip_date: '2027-02-01' })] });
      expect(future.insights.some(i => i.type === 'warning' && i.message.includes('no IRS standard mileage rate'))).toBe(true);
    });
  });
});
