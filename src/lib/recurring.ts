import type { ExpenseFrequency } from './expense-categories';

/** Frequencies with fixed dates. "Per turnover" has none, so HostFi can't add those by itself. */
export const REPEAT_FREQUENCIES = ['weekly', 'monthly', 'quarterly', 'semi-annual', 'annual'] as const satisfies readonly ExpenseFrequency[];

const MONTHS: Partial<Record<ExpenseFrequency, number>> = { monthly: 1, quarterly: 3, 'semi-annual': 6, annual: 12 };

/** Unpaid bills are added this many days before they're due, so the reminders have time to go out. */
export const UNPAID_LEAD_DAYS = 7;

/** The day of the month in a YYYY-MM-DD date. */
export const dayOfMonth = (date: string): number => Number(date.slice(8, 10));

export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/**
 * The occurrence after `date` (YYYY-MM-DD), or null for a frequency with no fixed dates. `day` is
 * the day the bill is really due: the 31st becomes the 28th in February and the 31st again in March.
 */
export function nextOccurrence(date: string, frequency: string, day: number | null = null): string | null {
  if (frequency === 'weekly') return addDays(date, 7);
  const months = MONTHS[frequency as ExpenseFrequency];
  if (!months) return null;
  const [y, m] = date.split('-').map(Number);
  const lastDay = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + months, Math.min(day ?? dayOfMonth(date), lastDay))).toISOString().slice(0, 10);
}

/** The first occurrence after `date` that isn't in the past. Earlier ones are left out, never added in bulk. */
export function nextFrom(date: string, frequency: string, today: string, day: number = dayOfMonth(date)): string | null {
  let next = nextOccurrence(date, frequency, day);
  while (next && next < today) next = nextOccurrence(next, frequency, day);
  return next;
}
