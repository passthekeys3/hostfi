import { isBankDeposit } from './payout-reconciliation';
import { depreciationForYear, type ConventionElections, type DepreciationYearResult } from './depreciation';
import {
  SCHEDULE_E_LINES,
  generatePropertyTaxSummary,
  generateTaxInsights,
  type PropertyTaxSummary,
  type TaxInsight,
} from './tax-mapping';
import {
  STANDARD_RATE_NOTE,
  estimatedRateMessage,
  formatMileageRate,
  formatYearMileageRate,
  mileageForYear,
  type MileageYearSummary,
} from './mileage';
import type { DepreciationAsset, Expense, MileageTrip, Property } from './types';

/** Revenue fields the Schedule E build reads. Satisfied by RevenueEntry rows. */
export interface ScheduleERevenueRow {
  property_id: string;
  amount?: number | null;
  payout_amount?: number | null;
  check_in?: string | null;
  payout_date?: string | null;
  date?: string | null;
  notes?: string | null;
}

/** The date a revenue row counts in for a tax year: check-in, else payout date, else booking date. */
export function revenueTaxDate(row: Pick<ScheduleERevenueRow, 'check_in' | 'payout_date' | 'date'>): string | null {
  return row.check_in || row.payout_date || row.date || null;
}

export function isRevenueInYear(row: Pick<ScheduleERevenueRow, 'check_in' | 'payout_date' | 'date'>, year: string | number): boolean {
  const date = revenueTaxDate(row);
  return !!date && date.startsWith(String(year));
}

export interface ExcludedDeposits {
  count: number;
  total: number;
}

export interface LineThreeSelection<T extends ScheduleERevenueRow> {
  /** Rows counted on line 3, by property. */
  used: Record<string, T[]>;
  /** Bank-deposit rows left out because the property has bookings that year, by property. */
  excludedRows: Record<string, T[]>;
  excluded: Record<string, ExcludedDeposits>;
}

const money = (n: number) => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const lineThreeAmount = (row: ScheduleERevenueRow) => row.payout_amount || row.amount || 0;

/**
 * Picks the revenue rows that make up line 3 for a tax year. Per property: when
 * it has any booking (a row that is not a bank deposit) in the year, bank
 * deposits are left out because they are the same income paid out. When it has
 * no bookings, the bank deposits are counted.
 */
export function selectLineThreeRevenue<T extends ScheduleERevenueRow>(rows: T[], year: string | number): LineThreeSelection<T> {
  const byProperty: Record<string, T[]> = {};
  for (const row of rows) {
    if (!isRevenueInYear(row, year)) continue;
    (byProperty[row.property_id] ??= []).push(row);
  }
  const used: Record<string, T[]> = {};
  const excludedRows: Record<string, T[]> = {};
  const excluded: Record<string, ExcludedDeposits> = {};
  for (const [propertyId, list] of Object.entries(byProperty)) {
    const bookings = list.filter(r => !isBankDeposit(r));
    if (bookings.length === 0) {
      used[propertyId] = list;
      continue;
    }
    used[propertyId] = bookings;
    const deposits = list.filter(isBankDeposit);
    if (deposits.length > 0) {
      excludedRows[propertyId] = deposits;
      excluded[propertyId] = { count: deposits.length, total: deposits.reduce((sum, r) => sum + lineThreeAmount(r), 0) };
    }
  }
  return { used, excludedRows, excluded };
}

export function excludedDepositsMessage(propertyName: string, year: string | number, info: ExcludedDeposits): string {
  const money = `$${info.total.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return `Left out ${info.count} bank deposit${info.count === 1 ? '' : 's'} (${money}) from rents for ${propertyName}: bookings for ${year} are already counted, so the deposits would count the same income twice.`;
}

/** Adds a property's standard mileage deduction to line 6 (Auto and travel) and to its total deductions. */
function addMileageToLineSix(summary: PropertyTaxSummary, mileage: MileageYearSummary): void {
  const entry = mileage.byProperty[summary.property.id];
  if (!entry || entry.deduction <= 0) return;
  const miles = entry.miles.toLocaleString('en-US', { maximumFractionDigits: 1 });
  const note = `Includes ${money(entry.deduction)} standard mileage deduction (${miles} miles at ${formatYearMileageRate(mileage.rate)}) from your HostFi mileage log.`;
  const existing = summary.lineItems.find(l => l.line === 6);
  if (existing) {
    existing.amount += entry.deduction;
    existing.notes = [...(existing.notes ?? []), note];
  } else {
    summary.lineItems.push({
      line: 6,
      description: SCHEDULE_E_LINES.find(l => l.line === 6)?.description ?? 'Auto and travel',
      amount: entry.deduction,
      expenses: [],
      notes: [note],
    });
    summary.lineItems.sort((a, b) => a.line - b.line);
  }
  summary.totalDeductions += entry.deduction;
  // Mileage is an auto/travel deduction, so the "no auto/travel logged" nudge no longer applies.
  summary.missingCategories = summary.missingCategories.filter(c => c !== 'auto/travel');
}

function mileageInsights(summaries: PropertyTaxSummary[], mileage: MileageYearSummary, properties: Property[]): TaxInsight[] {
  const insights: TaxInsight[] = [];
  const deducted = summaries.reduce((sum, s) => sum + (mileage.byProperty[s.property.id]?.deduction ?? 0), 0);
  if (deducted > 0) {
    insights.push({
      type: 'info',
      message: `${money(deducted)} of mileage is deducted on line 6 using the standard mileage rate (${mileage.rate.segments.length > 1 ? formatYearMileageRate(mileage.rate) : `${formatMileageRate(mileage.rate.rate)} for ${mileage.rate.rateYear}`}). ${STANDARD_RATE_NOTE}`,
    });
    if (mileage.rate.estimated) insights.push({ type: 'warning', message: estimatedRateMessage(mileage.rate) });
  }
  if (mileage.unassigned.trips > 0) {
    const miles = mileage.unassigned.miles.toLocaleString('en-US', { maximumFractionDigits: 1 });
    insights.push({
      type: 'warning',
      message: `${miles} miles from ${mileage.unassigned.trips} trip${mileage.unassigned.trips === 1 ? '' : 's'} have no property, so they are not deducted. Assign them to a property in your mileage log.`,
    });
  }
  // Trips on a primary residence are not a Schedule E deduction.
  const primaryIds = new Set(properties.filter(p => p.property_type === 'primary').map(p => p.id));
  const primary = Object.values(mileage.byProperty).filter(e => primaryIds.has(e.propertyId));
  if (primary.length > 0) {
    const miles = primary.reduce((sum, e) => sum + e.miles, 0).toLocaleString('en-US', { maximumFractionDigits: 1 });
    insights.push({
      type: 'warning',
      message: `${miles} miles are assigned to a primary residence, which is not on Schedule E, so they are not deducted.`,
    });
  }
  return insights;
}

export interface ScheduleEResult {
  /** Properties with activity for the year (shown on the tax page, exported). */
  propertySummaries: PropertyTaxSummary[];
  /** Non-primary properties with no expenses or rents for the year. */
  emptyProperties: PropertyTaxSummary[];
  revenueByProperty: Record<string, Array<{ payout_amount: number }>>;
  /** Bank deposits left out of line 3 because bookings already cover the property for the year. */
  excludedDeposits: Record<string, ExcludedDeposits>;
  depreciationYear: DepreciationYearResult;
  /** Standard mileage by property for the year (the deductions are included in line 6). */
  mileage: MileageYearSummary;
  insights: TaxInsight[];
  totalDeductions: number;
  totalNeedsAsset: number;
}

/**
 * Schedule E per-property summaries for one tax year. Primary residences are
 * excluded. Line 3 (rents) is injected from revenue (payout amount, else gross).
 * Line 18 comes from the depreciation schedules. Line 6 adds the standard
 * mileage deduction from the mileage log.
 */
export function buildScheduleESummaries(input: {
  properties: Property[];
  expenses: Expense[];
  revenue: ScheduleERevenueRow[];
  assets: DepreciationAsset[];
  /** Mileage log. Each property's standard mileage deduction is added to line 6. */
  trips?: Array<Pick<MileageTrip, 'trip_date' | 'miles' | 'round_trip' | 'property_id'>>;
  /** Per-year convention elections (mid-quarter). Missing years use half-year. */
  conventions?: ConventionElections;
  year: string | number;
}): ScheduleEResult {
  const yearKey = String(input.year);
  const yearExpenses = input.expenses.filter(exp => exp.date.startsWith(yearKey));
  const selection = selectLineThreeRevenue(input.revenue, yearKey);
  const revenueByProperty: Record<string, Array<{ payout_amount: number }>> = {};
  for (const [propertyId, rows] of Object.entries(selection.used)) {
    revenueByProperty[propertyId] = rows.map(r => ({ payout_amount: lineThreeAmount(r) }));
  }

  // Line 18 is the year's depreciation from the schedules. Expenses linked to an asset are covered by it.
  const depreciationYear = depreciationForYear(input.assets, Number(yearKey), input.conventions);
  const linkedExpenseIds = new Set(
    input.assets.map(a => a.expense_id).filter((id): id is string => !!id)
  );

  const mileage = mileageForYear(input.trips ?? [], Number(yearKey));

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
      addMileageToLineSix(summary, mileage);
      return summary;
    });

  // Rents alone count as activity: a property with income but no logged expenses
  // still has to be on Schedule E (and in every export built from these summaries).
  const hasActivity = (s: PropertyTaxSummary) =>
    s.totalDeductions > 0 || s.needsAssetExpenses.length > 0 || s.mortgagePaymentTotal > 0 ||
    s.lineItems.some(l => l.expenses.length > 0) || (revenueByProperty[s.property.id]?.length ?? 0) > 0;
  const propertySummaries = allPropertySummaries.filter(hasActivity);
  const emptyProperties = allPropertySummaries.filter(s => !hasActivity(s));

  const insights = generateTaxInsights(propertySummaries, depreciationYear.warnings);
  for (const property of input.properties) {
    if (property.property_type === 'primary') continue;
    const info = selection.excluded[property.id];
    if (info) insights.push({ type: 'info', message: excludedDepositsMessage(property.name, yearKey, info) });
  }

  insights.push(...mileageInsights(propertySummaries, mileage, input.properties));

  return {
    propertySummaries,
    emptyProperties,
    revenueByProperty,
    depreciationYear,
    mileage,
    excludedDeposits: selection.excluded,
    insights,
    totalDeductions: propertySummaries.reduce((sum, s) => sum + s.totalDeductions, 0),
    totalNeedsAsset: propertySummaries.reduce((sum, s) => sum + s.needsAssetTotal, 0),
  };
}
