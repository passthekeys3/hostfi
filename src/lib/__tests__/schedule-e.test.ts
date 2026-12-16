import { describe, it, expect } from 'vitest';
import { buildScheduleESummaries, isRevenueInYear } from '../schedule-e';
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
