import type { SupabaseClient } from '@supabase/supabase-js';

import { fetchAll, MAX_ROWS } from '@/lib/fetch-all';

export { fetchAll, MAX_ROWS };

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
