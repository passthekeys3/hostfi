import type { SupabaseClient } from '@supabase/supabase-js';
import { buildPropertyPnL, type PropertyPnLRow } from './property-pnl';
import { getCategoryConfig, isCashExpense } from './expense-categories';
import { csvAmountCell, csvCell } from './depreciation-export';
import { canAccessFeature, type Plan } from './feature-gates';

/** Reports page gate: the same feature key the page and sidebar use. */
export const REPORTS_FEATURE = 'reports';

/** Profile email preference that turns the monthly P&L email on. Off unless explicitly true. */
export const MONTHLY_PNL_PREF = 'email_monthly_pnl';

export function canUseReports(plan: string | null | undefined): boolean {
  return canAccessFeature((plan || 'free') as Plan, REPORTS_FEATURE);
}

/** Monthly P&L is opt-in: only an explicit `true` counts, a missing key or null preferences do not. */
export function isMonthlyPnLEnabled(prefs: unknown): boolean {
  return !!prefs && typeof prefs === 'object' && (prefs as Record<string, unknown>)[MONTHLY_PNL_PREF] === true;
}

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function monthLabel(year: number, month: number): string {
  return `${MONTH_NAMES[month - 1]} ${year}`;
}

/** Parse a "YYYY-MM" key (the Reports page month selector value). Null when malformed or out of range. */
export function parseReportMonth(value: unknown, now: Date = new Date()): { year: number; month: number } | null {
  if (typeof value !== 'string') return null;
  const match = /^(\d{4})-(\d{2})$/.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (month < 1 || month > 12) return null;
  if (year < 2000 || year > now.getUTCFullYear() + 1) return null;
  return { year, month };
}

/** The calendar month before `now`, in UTC (the monthly cron fires on the 1st at 13:00 UTC). */
export function previousMonth(now: Date = new Date()): { year: number; month: number } {
  const month = now.getUTCMonth(); // 0-based, so this is already last month's 1-based number
  return month === 0 ? { year: now.getUTCFullYear() - 1, month: 12 } : { year: now.getUTCFullYear(), month };
}

export function monthRange(year: number, month: number): { start: string; end: string } {
  const pad = (n: number) => String(n).padStart(2, '0');
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return { start: `${year}-${pad(month)}-01`, end: `${year}-${pad(month)}-${pad(lastDay)}` };
}

export interface MonthlyPnL {
  year: number;
  month: number;
  label: string;
  start: string;
  end: string;
  totals: { bookings: number; gross: number; fees: number; net: number; expenses: number; profit: number };
  properties: PropertyPnLRow[];
  categories: { category: string; label: string; amount: number }[];
}

export interface PnLInputRows {
  properties: { id: string; name: string }[];
  revenue: { property_id: string; amount?: number | null; payout_amount?: number | null; check_in?: string | null; date?: string | null }[];
  expenses: { property_id: string; amount: number; category?: string | null; date?: string | null }[];
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Month P&L by property. Uses the same buildPropertyPnL the Revenue page uses, so a
 * booking counts in the month of its check-in (or date) and mortgage interest stays out of spend.
 */
export function buildMonthlyPnL(rows: PnLInputRows, year: number, month: number): MonthlyPnL {
  const { start, end } = monthRange(year, month);
  const revenue = rows.revenue.map(r => ({
    property_id: r.property_id,
    amount: r.amount == null ? 0 : Number(r.amount),
    payout_amount: r.payout_amount == null ? undefined : Number(r.payout_amount),
    check_in: r.check_in ?? undefined,
    date: r.date ?? undefined,
  }));
  const expenses = rows.expenses.map(e => ({
    property_id: e.property_id,
    amount: Number(e.amount) || 0,
    category: e.category ?? undefined,
    date: e.date ?? undefined,
  }));

  const properties = buildPropertyPnL(rows.properties, revenue, expenses, year, month)
    .filter(p => p.bookings > 0 || p.expenses !== 0);

  const sum = (pick: (p: PropertyPnLRow) => number) => round2(properties.reduce((s, p) => s + pick(p), 0));
  const totals = {
    bookings: properties.reduce((s, p) => s + p.bookings, 0),
    gross: sum(p => p.gross),
    fees: sum(p => p.fees),
    net: sum(p => p.net),
    expenses: sum(p => p.expenses),
    profit: sum(p => p.profit),
  };

  const known = new Set(rows.properties.map(p => p.id));
  const byCategory = new Map<string, number>();
  for (const e of expenses) {
    if (!known.has(e.property_id) || !isCashExpense(e)) continue;
    if (!e.date || e.date < start || e.date > end) continue;
    const key = e.category || 'other';
    byCategory.set(key, (byCategory.get(key) ?? 0) + e.amount);
  }
  const categories = [...byCategory.entries()]
    .map(([category, amount]) => ({ category, label: getCategoryConfig(category).label, amount: round2(amount) }))
    .sort((a, b) => b.amount - a.amount);

  return { year, month, label: monthLabel(year, month), start, end, totals, properties, categories };
}

/** True when there is nothing to report for the month. */
export function isEmptyPnL(pnl: MonthlyPnL): boolean {
  return pnl.totals.bookings === 0 && pnl.totals.expenses === 0;
}

/** Reads the user's rows for the month and builds the P&L. Always scoped to userId. */
export async function loadMonthlyPnL(
  supabase: SupabaseClient,
  userId: string,
  year: number,
  month: number,
): Promise<MonthlyPnL> {
  const { start, end } = monthRange(year, month);
  const [properties, revenue, expenses] = await Promise.all([
    supabase.from('properties').select('id, name').eq('user_id', userId),
    supabase
      .from('revenue')
      .select('property_id, amount, payout_amount, check_in, date')
      .eq('user_id', userId)
      .or(`and(date.gte.${start},date.lte.${end}),and(check_in.gte.${start},check_in.lte.${end})`),
    supabase
      .from('expenses')
      .select('property_id, amount, category, date')
      .eq('user_id', userId)
      .gte('date', start)
      .lte('date', end),
  ]);
  const failed = properties.error || revenue.error || expenses.error;
  if (failed) throw new Error(`Could not load report data: ${failed.message}`);

  return buildMonthlyPnL(
    {
      properties: properties.data ?? [],
      revenue: revenue.data ?? [],
      expenses: expenses.data ?? [],
    },
    year,
    month,
  );
}

/** CSV of the per-property P&L plus an expense-by-category section. Free text is formula-guarded. */
export function monthlyPnLCsv(pnl: MonthlyPnL): string {
  const header = ['Property', 'Bookings', 'Gross revenue', 'Platform fees', 'Net revenue', 'Expenses', 'Profit'];
  const line = (name: string, r: { bookings: number; gross: number; fees: number; net: number; expenses: number; profit: number }) =>
    [csvCell(name), csvCell(r.bookings), csvAmountCell(r.gross), csvAmountCell(r.fees), csvAmountCell(r.net), csvAmountCell(r.expenses), csvAmountCell(r.profit)].join(',');
  return [
    csvCell(`${pnl.label} profit and loss`),
    header.map(h => csvCell(h)).join(','),
    ...pnl.properties.map(p => line(p.property.name, p)),
    line('Total', pnl.totals),
    '',
    [csvCell('Expense category'), csvCell('Amount')].join(','),
    ...pnl.categories.map(c => [csvCell(c.label), csvAmountCell(c.amount)].join(',')),
  ].join('\n');
}

export function monthlyPnLCsvFilename(pnl: MonthlyPnL): string {
  return `hostfi-pnl-${pnl.year}-${String(pnl.month).padStart(2, '0')}.csv`;
}
