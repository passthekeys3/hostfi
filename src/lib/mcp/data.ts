import type { SupabaseClient } from '@supabase/supabase-js';

/** Rows read per request, and the most rows one tool call will read. */
const PAGE = 1000;
export const MAX_ROWS = 20_000;

type PageResult<T> = PromiseLike<{ data: T[] | null; error: { message: string } | null }>;

/**
 * Reads every row a query matches, a page at a time (the database API returns at most 1000 rows per
 * request). Stops at MAX_ROWS and says so, so a tool can tell the host the answer may be partial.
 */
export async function fetchAll<T>(page: (from: number, to: number) => PageResult<T>): Promise<{ rows: T[]; truncated: boolean }> {
  const rows: T[] = [];
  for (let from = 0; from < MAX_ROWS; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    const batch = data ?? [];
    rows.push(...batch);
    if (batch.length < PAGE) return { rows, truncated: false };
  }
  return { rows, truncated: true };
}

export interface DateRange {
  from: string;
  to: string;
}

/** First and last day of a year, or of one month in it. */
export function periodRange(year?: number, month?: number): DateRange | null {
  if (year == null) return null;
  if (month == null) return { from: `${year}-01-01`, to: `${year}-12-31` };
  const mm = String(month).padStart(2, '0');
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return { from: `${year}-${mm}-01`, to: `${year}-${mm}-${String(last).padStart(2, '0')}` };
}

export interface PropertyRef {
  id: string;
  name: string;
}

export async function loadProperties(supabase: SupabaseClient): Promise<PropertyRef[]> {
  const { rows } = await fetchAll<PropertyRef>((from, to) =>
    supabase.from('properties').select('id, name').order('created_at', { ascending: true }).range(from, to)
  );
  return rows;
}
