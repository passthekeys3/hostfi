import { depreciationForYear, type DepreciationYearResult } from './depreciation';
import {
  generatePropertyTaxSummary,
  generateTaxInsights,
  type PropertyTaxSummary,
  type TaxInsight,
} from './tax-mapping';
import type { DepreciationAsset, Expense, Property } from './types';

/** Revenue fields the Schedule E build reads. Satisfied by RevenueEntry rows. */
export interface ScheduleERevenueRow {
  property_id: string;
  amount?: number | null;
  payout_amount?: number | null;
  check_in?: string | null;
  payout_date?: string | null;
  date?: string | null;
}

/** The date a revenue row counts in for a tax year: check-in, else payout date, else booking date. */
export function revenueTaxDate(row: Pick<ScheduleERevenueRow, 'check_in' | 'payout_date' | 'date'>): string | null {
  return row.check_in || row.payout_date || row.date || null;
}

export function isRevenueInYear(row: Pick<ScheduleERevenueRow, 'check_in' | 'payout_date' | 'date'>, year: string | number): boolean {
  const date = revenueTaxDate(row);
  return !!date && date.startsWith(String(year));
}

export interface ScheduleEResult {
  /** Properties with activity for the year (shown on the tax page, exported). */
  propertySummaries: PropertyTaxSummary[];
  /** Non-primary properties with no expenses for the year. */
  emptyProperties: PropertyTaxSummary[];
  revenueByProperty: Record<string, Array<{ payout_amount: number }>>;
  depreciationYear: DepreciationYearResult;
  insights: TaxInsight[];
  totalDeductions: number;
  totalNeedsAsset: number;
}

/**
 * Schedule E per-property summaries for one tax year. Primary residences are
 * excluded. Line 3 (rents) is injected from revenue (payout amount, else gross).
 * Line 18 comes from the depreciation schedules.
 */
export function buildScheduleESummaries(input: {
  properties: Property[];
  expenses: Expense[];
  revenue: ScheduleERevenueRow[];
  assets: DepreciationAsset[];
  year: string | number;
}): ScheduleEResult {
  const yearKey = String(input.year);
  const yearExpenses = input.expenses.filter(exp => exp.date.startsWith(yearKey));
  const yearRevenue = input.revenue.filter(rev => isRevenueInYear(rev, yearKey));

  const revenueByProperty: Record<string, Array<{ payout_amount: number }>> = {};
  for (const rev of yearRevenue) {
    if (!revenueByProperty[rev.property_id]) revenueByProperty[rev.property_id] = [];
    revenueByProperty[rev.property_id].push({ payout_amount: rev.payout_amount || rev.amount || 0 });
  }

  // Line 18 is the year's depreciation from the schedules. Expenses linked to an asset are covered by it.
  const depreciationYear = depreciationForYear(input.assets, Number(yearKey));
  const linkedExpenseIds = new Set(
    input.assets.map(a => a.expense_id).filter((id): id is string => !!id)
  );

  const allPropertySummaries = input.properties
    .filter(p => p.property_type !== 'primary')
    .map(property => {
      const summary = generatePropertyTaxSummary(property, yearExpenses, {
        depreciation: depreciationYear.byProperty[property.id] ?? 0,
        linkedExpenseIds,
      });
      // Inject revenue into Line 3 (Rents received)
      const propRevenue = revenueByProperty[property.id] || [];
      const totalRevenue = propRevenue.reduce((sum, r) => sum + r.payout_amount, 0);
      summary.lineItems = summary.lineItems.map(li =>
        li.line === 3 ? { ...li, amount: totalRevenue } : li
      );
      return summary;
    });

  const hasActivity = (s: PropertyTaxSummary) =>
    s.totalDeductions > 0 || s.needsAssetExpenses.length > 0 || s.mortgagePaymentTotal > 0 || s.lineItems.some(l => l.expenses.length > 0);
  const propertySummaries = allPropertySummaries.filter(hasActivity);
  const emptyProperties = allPropertySummaries.filter(s => !hasActivity(s));

  return {
    propertySummaries,
    emptyProperties,
    revenueByProperty,
    depreciationYear,
    insights: generateTaxInsights(propertySummaries, depreciationYear.warnings),
    totalDeductions: propertySummaries.reduce((sum, s) => sum + s.totalDeductions, 0),
    totalNeedsAsset: propertySummaries.reduce((sum, s) => sum + s.needsAssetTotal, 0),
  };
}
