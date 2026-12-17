/**
 * 90-day cash-flow forecast. Pure functions only: callers pass the rows and
 * today's date, so nothing here reads the clock or the database.
 *
 * Rules
 * - Inflows: each booking row is expected on its payout date. With no payout
 *   date it is expected on check-in plus a per-platform lag. The code does not
 *   know any platform lag, so the lag table defaults to empty and the check-in
 *   date is used as is. Rows whose expected date is before today are treated as
 *   already received and left out. Bank deposits imported from Plaid are actual
 *   past cash and are always left out. The amount is the net payout.
 * - Outflows, bills: expenses that are not paid and have a due date. A bill
 *   that is already past due is shown on today. Bills with no due date cannot
 *   be placed on the calendar; they are counted and reported separately.
 * - Outflows, recurring: an expense series (same vendor, category and property)
 *   is recurring when it shows up in at least 3 of the 4 calendar months before
 *   the current month and the monthly amounts are within 15% of each other
 *   (largest minus smallest, divided by largest). It is projected on its usual
 *   day of month (median day, clamped to the month length) for the median
 *   monthly amount. A month that already has an expense of that series (paid or
 *   not) is not projected again.
 * - Running total: starts at the bank balance when one is passed in. HostFi does
 *   not store bank balances today, so the total starts at 0 and is labelled
 *   "net change".
 * - Weekly buckets start on today and run 7 days each; the last one is short.
 */

import { isCashExpense } from './expense-categories';
import { isBankDeposit } from './payout-reconciliation';
import { netPayout } from './profit';

export const FORECAST_DAYS = 90;
export const RECURRING_LOOKBACK_MONTHS = 4;
export const RECURRING_MIN_MONTHS = 3;
export const RECURRING_AMOUNT_TOLERANCE = 0.15;

export interface CashFlowRevenueRow {
  id: string;
  propertyId: string;
  platform?: string | null;
  guestName?: string | null;
  /** Booking date. For PMS rows this is the check-in date. */
  date?: string | null;
  checkIn?: string | null;
  payoutDate?: string | null;
  amount?: number | null;
  payoutAmount?: number | null;
  platformFee?: number | null;
  notes?: string | null;
}

export interface CashFlowExpenseRow {
  id: string;
  propertyId: string;
  category?: string | null;
  vendor?: string | null;
  description?: string | null;
  amount: number;
  /** Expense date. */
  date?: string | null;
  dueDate?: string | null;
  status?: string | null;
}

export interface CashFlowInflow {
  id: string;
  date: string;
  amount: number;
  propertyId: string;
  platform: string;
  guestName: string | null;
  basis: 'payout_date' | 'check_in';
}

export interface CashFlowBill {
  id: string;
  date: string;
  dueDate: string;
  amount: number;
  propertyId: string;
  label: string;
  overdue: boolean;
}

export interface CashFlowRecurring {
  key: string;
  date: string;
  amount: number;
  propertyId: string;
  label: string;
  category: string;
}

export interface CashFlowDay {
  date: string;
  inflow: number;
  outflow: number;
  net: number;
  /** Running total at the end of the day. */
  total: number;
}

export interface CashFlowWeek {
  start: string;
  end: string;
  inflow: number;
  outflow: number;
  net: number;
  /** Running total at the end of the week. */
  endingTotal: number;
}

export interface CashFlowForecast {
  startDate: string;
  endDate: string;
  /** True when the total starts from a real bank balance. */
  hasBalance: boolean;
  startingBalance: number;
  inflows: CashFlowInflow[];
  bills: CashFlowBill[];
  recurring: CashFlowRecurring[];
  days: CashFlowDay[];
  weeks: CashFlowWeek[];
  totalInflow: number;
  totalOutflow: number;
  net: number;
  endingTotal: number;
  lowest: { date: string; amount: number };
  undatedBills: { count: number; total: number };
}

export interface CashFlowOptions {
  /** Bank balance today. Null or omitted means the total is a net change from 0. */
  startingBalance?: number | null;
  /** Days between check-in and payout by platform, used only when there is no payout date. */
  platformLagDays?: Record<string, number>;
  days?: number;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

// --- date-only helpers (UTC arithmetic, no time zone drift) -----------------

function parseYmd(value: string | null | undefined): { y: number; m: number; d: number } | null {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  return { y, m, d };
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function ymd(y: number, m: number, d: number): string {
  return `${y}-${pad(m)}-${pad(d)}`;
}

export function addDays(date: string, days: number): string {
  const p = parseYmd(date);
  if (!p) return date;
  const t = new Date(Date.UTC(p.y, p.m - 1, p.d + days));
  return ymd(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}

function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** Month index (year * 12 + month - 1) so months can be compared and stepped. */
function monthIndex(date: string | null | undefined): number | null {
  const p = parseYmd(date);
  return p ? p.y * 12 + (p.m - 1) : null;
}

function dateInMonth(index: number, day: number): string {
  const y = Math.floor(index / 12);
  const m = (index % 12) + 1;
  return ymd(y, m, Math.min(day, daysInMonth(y, m)));
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

// --- inflows ----------------------------------------------------------------

/** Expected payout date for a booking row, or null when it has no usable date. */
export function expectedPayoutDate(
  row: Pick<CashFlowRevenueRow, 'payoutDate' | 'checkIn' | 'date' | 'platform'>,
  platformLagDays: Record<string, number> = {},
): { date: string; basis: 'payout_date' | 'check_in' } | null {
  if (parseYmd(row.payoutDate)) {
    return { date: String(row.payoutDate).slice(0, 10), basis: 'payout_date' };
  }
  const checkIn = parseYmd(row.checkIn) ? row.checkIn : parseYmd(row.date) ? row.date : null;
  if (!checkIn) return null;
  const lag = platformLagDays[row.platform || ''] ?? 0;
  return { date: addDays(checkIn.slice(0, 10), lag), basis: 'check_in' };
}

export function upcomingInflows(
  rows: CashFlowRevenueRow[],
  today: string,
  endDate: string,
  platformLagDays: Record<string, number> = {},
): CashFlowInflow[] {
  const out: CashFlowInflow[] = [];
  for (const row of rows) {
    if (isBankDeposit({ notes: row.notes })) continue;
    const expected = expectedPayoutDate(row, platformLagDays);
    if (!expected || expected.date < today || expected.date > endDate) continue;
    const amount = round2(
      netPayout({ amount: row.amount, payout_amount: row.payoutAmount, platform_fee: row.platformFee }),
    );
    if (!(amount > 0)) continue;
    out.push({
      id: row.id,
      date: expected.date,
      amount,
      propertyId: row.propertyId,
      platform: row.platform || 'other',
      guestName: row.guestName || null,
      basis: expected.basis,
    });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
}

// --- bills ------------------------------------------------------------------

function expenseLabel(row: Pick<CashFlowExpenseRow, 'vendor' | 'description' | 'category'>): string {
  return row.vendor?.trim() || row.description?.trim() || row.category || 'Bill';
}

export function upcomingBills(
  rows: CashFlowExpenseRow[],
  today: string,
  endDate: string,
): { bills: CashFlowBill[]; undated: { count: number; total: number } } {
  const bills: CashFlowBill[] = [];
  let undatedCount = 0;
  let undatedTotal = 0;
  for (const row of rows) {
    if (!isCashExpense(row) || row.status === 'paid' || !(row.amount > 0)) continue;
    if (!parseYmd(row.dueDate)) {
      undatedCount += 1;
      undatedTotal += row.amount;
      continue;
    }
    const dueDate = String(row.dueDate).slice(0, 10);
    if (dueDate > endDate) continue;
    const overdue = dueDate < today;
    bills.push({
      id: row.id,
      date: overdue ? today : dueDate,
      dueDate,
      amount: round2(row.amount),
      propertyId: row.propertyId,
      label: expenseLabel(row),
      overdue,
    });
  }
  bills.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  return { bills, undated: { count: undatedCount, total: round2(undatedTotal) } };
}

// --- recurring expenses -----------------------------------------------------

function seriesKey(row: Pick<CashFlowExpenseRow, 'vendor' | 'category' | 'propertyId'>): string | null {
  const vendor = (row.vendor || '').trim().toLowerCase();
  if (!vendor) return null;
  return `${vendor}|${row.category || 'other'}|${row.propertyId}`;
}

/**
 * Recurring series found in the history, projected onto the forecast window.
 * `today` fixes "the current month"; the 4 complete months before it are the
 * look-back window.
 */
export function projectRecurring(
  rows: CashFlowExpenseRow[],
  today: string,
  endDate: string,
): CashFlowRecurring[] {
  const current = monthIndex(today);
  const last = monthIndex(endDate);
  if (current == null || last == null) return [];

  const series = new Map<string, CashFlowExpenseRow[]>();
  for (const row of rows) {
    if (!isCashExpense(row) || !(row.amount > 0)) continue;
    const key = seriesKey(row);
    if (!key || !parseYmd(row.date)) continue;
    const list = series.get(key) || [];
    list.push(row);
    series.set(key, list);
  }

  const out: CashFlowRecurring[] = [];
  for (const [key, list] of series) {
    // Per-month totals and days over the look-back window.
    const monthly = new Map<number, { amount: number; days: number[] }>();
    for (const row of list) {
      const idx = monthIndex(row.date);
      if (idx == null || idx >= current || idx < current - RECURRING_LOOKBACK_MONTHS) continue;
      const entry = monthly.get(idx) || { amount: 0, days: [] };
      entry.amount += row.amount;
      entry.days.push(parseYmd(row.date)!.d);
      monthly.set(idx, entry);
    }
    if (monthly.size < RECURRING_MIN_MONTHS) continue;

    const amounts = [...monthly.values()].map(m => m.amount);
    const max = Math.max(...amounts);
    const min = Math.min(...amounts);
    if (max <= 0 || (max - min) / max > RECURRING_AMOUNT_TOLERANCE) continue;

    const day = Math.round(median([...monthly.values()].flatMap(m => m.days)));
    const amount = round2(median(amounts));
    const monthsWithExpense = new Set<number>();
    for (const row of list) {
      const idx = monthIndex(row.date);
      if (idx != null) monthsWithExpense.add(idx);
      const due = monthIndex(row.dueDate);
      if (due != null && row.status !== 'paid') monthsWithExpense.add(due);
    }

    const sample = [...list].sort((a, b) => String(a.date).localeCompare(String(b.date))).pop() as CashFlowExpenseRow;
    for (let idx = current; idx <= last; idx++) {
      if (monthsWithExpense.has(idx)) continue;
      const date = dateInMonth(idx, day);
      if (date < today || date > endDate) continue;
      out.push({
        key,
        date,
        amount,
        propertyId: sample.propertyId,
        label: expenseLabel(sample),
        category: sample.category || 'other',
      });
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.key.localeCompare(b.key));
}

// --- forecast ---------------------------------------------------------------

export function buildCashFlowForecast(
  revenue: CashFlowRevenueRow[],
  expenses: CashFlowExpenseRow[],
  today: string,
  options: CashFlowOptions = {},
): CashFlowForecast {
  const horizon = options.days ?? FORECAST_DAYS;
  const endDate = addDays(today, horizon - 1);
  const hasBalance = options.startingBalance != null && Number.isFinite(options.startingBalance);
  const startingBalance = hasBalance ? round2(options.startingBalance as number) : 0;

  const inflows = upcomingInflows(revenue, today, endDate, options.platformLagDays);
  const { bills, undated } = upcomingBills(expenses, today, endDate);
  const recurring = projectRecurring(expenses, today, endDate);

  const inByDate = new Map<string, number>();
  const outByDate = new Map<string, number>();
  for (const item of inflows) inByDate.set(item.date, (inByDate.get(item.date) || 0) + item.amount);
  for (const item of bills) outByDate.set(item.date, (outByDate.get(item.date) || 0) + item.amount);
  for (const item of recurring) outByDate.set(item.date, (outByDate.get(item.date) || 0) + item.amount);

  const days: CashFlowDay[] = [];
  let total = startingBalance;
  let lowest = { date: today, amount: Number.POSITIVE_INFINITY };
  for (let i = 0; i < horizon; i++) {
    const date = addDays(today, i);
    const inflow = round2(inByDate.get(date) || 0);
    const outflow = round2(outByDate.get(date) || 0);
    total = round2(total + inflow - outflow);
    days.push({ date, inflow, outflow, net: round2(inflow - outflow), total });
    if (total < lowest.amount) lowest = { date, amount: total };
  }

  const weeks: CashFlowWeek[] = [];
  for (let i = 0; i < days.length; i += 7) {
    const slice = days.slice(i, i + 7);
    const inflow = round2(slice.reduce((s, d) => s + d.inflow, 0));
    const outflow = round2(slice.reduce((s, d) => s + d.outflow, 0));
    weeks.push({
      start: slice[0].date,
      end: slice[slice.length - 1].date,
      inflow,
      outflow,
      net: round2(inflow - outflow),
      endingTotal: slice[slice.length - 1].total,
    });
  }

  const totalInflow = round2(days.reduce((s, d) => s + d.inflow, 0));
  const totalOutflow = round2(days.reduce((s, d) => s + d.outflow, 0));
  return {
    startDate: today,
    endDate,
    hasBalance,
    startingBalance,
    inflows,
    bills,
    recurring,
    days,
    weeks,
    totalInflow,
    totalOutflow,
    net: round2(totalInflow - totalOutflow),
    endingTotal: days.length ? days[days.length - 1].total : startingBalance,
    lowest: Number.isFinite(lowest.amount) ? lowest : { date: today, amount: startingBalance },
    undatedBills: undated,
  };
}
