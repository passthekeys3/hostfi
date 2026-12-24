import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Records the database erases along with their property. A host may need them for taxes, so a
 * property that has any can't be deleted, only set to inactive.
 */
const RECORD_TABLES = [
  ['expenses', 'expense', 'expenses'],
  ['expense_splits', 'share of a split expense', 'shares of split expenses'],
  ['revenue', 'revenue entry', 'revenue entries'],
  ['depreciation_assets', 'depreciation asset', 'depreciation assets'],
  ['participation_hours', 'hours entry', 'hours entries'],
  ['property_permits', 'permit', 'permits'],
  ['occupancy_tax_remittances', 'occupancy tax payment', 'occupancy tax payments'],
] as const;

/** What deleting this property would erase, such as ["12 expenses", "1 permit"]. Throws if it can't tell. */
export async function recordsLostWithProperty(supabase: SupabaseClient, propertyId: string): Promise<string[]> {
  const counts = await Promise.all(
    RECORD_TABLES.map(async ([table, one, many]) => {
      const { count, error } = await supabase
        .from(table)
        .select('property_id', { count: 'exact', head: true })
        .eq('property_id', propertyId);
      if (error || count == null) throw new Error(`Could not count ${table}: ${error?.message ?? 'no count'}`);
      return count > 0 ? `${count} ${count === 1 ? one : many}` : null;
    })
  );
  return counts.filter((c): c is string => c !== null);
}
