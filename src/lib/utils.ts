import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatCurrency(amount: number | null | undefined): string {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(amount ?? 0);
}

/** Calendar date from a date-only string. `new Date('YYYY-MM-DD')` is UTC midnight and shifts the day in the US. */
export function parseDateOnly(value: string | null | undefined): Date | null {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isNaN(date.getTime()) ? null : date;
}

export function todayDateInput(now = new Date()): string {
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

/**
 * Whole calendar days from one YYYY-MM-DD date to another (negative when `to`
 * is earlier). Both are read as calendar dates, so the result does not depend
 * on the time of day or the viewer's time zone. Returns null for bad input.
 */
export function daysBetweenDates(from: string | null | undefined, to: string | null | undefined): number | null {
  const a = from ? /^(\d{4})-(\d{2})-(\d{2})/.exec(from) : null;
  const b = to ? /^(\d{4})-(\d{2})-(\d{2})/.exec(to) : null;
  if (!a || !b) return null;
  const ms = Date.UTC(Number(b[1]), Number(b[2]) - 1, Number(b[3])) - Date.UTC(Number(a[1]), Number(a[2]) - 1, Number(a[3]));
  return Number.isNaN(ms) ? null : Math.round(ms / 86_400_000);
}

/** True for a real calendar date written YYYY-MM-DD (a time part may follow). Rejects 2026-13-45. */
export function isCalendarDate(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
}

export function formatDate(date: string | null): string {
  const parsed = parseDateOnly(date);
  if (!parsed) return '—';
  return parsed.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

export function plural(count: number, singular: string, pluralForm?: string): string {
  const word = count === 1 ? singular : (pluralForm ?? `${singular}s`);
  return `${count} ${word}`;
}

export function getStatusColor(status: string): string {
  switch (status) {
    case 'paid': return 'bg-teal-500/10 text-teal-600 border-teal-500/20';
    case 'pending': return 'bg-yellow-500/10 text-yellow-600 border-yellow-500/20';
    case 'overdue': return 'bg-red-500/10 text-red-600 border-red-500/20';
    case 'scheduled': return 'bg-blue-500/10 text-blue-600 border-blue-500/20';
    case 'active': return 'bg-teal-500/10 text-teal-600 border-teal-500/20';
    case 'inactive': return 'bg-zinc-500/10 text-zinc-600 border-zinc-500/20';
    default: return 'bg-zinc-500/10 text-zinc-600 border-zinc-500/20';
  }
}

export function getPropertyTypeLabel(type: string): string {
  switch (type) {
    case 'str': return 'Short-term rental';
    case 'ltr': return 'Long-term rental';
    case 'primary': return 'Primary residence';
    case 'arbitrage': return 'Rental arbitrage';
    default: return type;
  }
}

/**
 * The status to show for a bill. Nothing stores "overdue" automatically, so a pending bill whose
 * due date is before today shows as overdue, the same rule the alerts use. `today` is YYYY-MM-DD;
 * when it is empty (not read on the client yet) the stored status is returned.
 */
export function displayBillStatus(
  bill: { status: string; due_date?: string | null },
  today: string
): string {
  if (bill.status === 'pending' && today && bill.due_date && bill.due_date < today) return 'overdue';
  return bill.status;
}
