import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Inactive properties.
 *
 * A property marked inactive is not billed as an extra property (see property-billing.ts), so
 * new entries (expenses, revenue, trips, assets, hours, permits, recurring expenses) can't be
 * added to it by a person. Existing entries stay editable and deletable, and entries that
 * arrive on their own (PMS, bank and email imports) are not blocked, because they record
 * money that already moved.
 *
 * The database backs this up for browser sessions (migration 20270102_block_inactive_property_entries.sql);
 * the routes that write with the service role check it themselves. No runtime server imports here,
 * so the pure helpers are safe in client components.
 */

export const INACTIVE_PROPERTY_MESSAGE =
  "This property is inactive, so new entries can't be added to it. Reactivate it on its property page first.";

/** Marker the database puts at the start of its refusal (trigger guard_inactive_property_entry). */
const DB_MARKER = 'hostfi_property_inactive';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isInactiveProperty(property: { status?: string | null } | null | undefined): boolean {
  return property?.status === 'inactive';
}

/** True for the database's refusal to add an entry to an inactive property. */
export function isInactivePropertyError(error: unknown): boolean {
  const message = (error as { message?: unknown } | null | undefined)?.message;
  return typeof message === 'string' && message.includes(DB_MARKER);
}

/** The friendly message for our refusal, otherwise `fallback`. For showing a failed write to the user. */
export function entryErrorMessage(error: unknown, fallback: string): string {
  return isInactivePropertyError(error) ? INACTIVE_PROPERTY_MESSAGE : fallback;
}

/**
 * Properties a new entry may be added to. Pass `currentId` when editing an existing entry so its
 * own property stays in the list even if it is inactive.
 */
export function selectableProperties<T extends { id: string; status?: string | null }>(
  properties: readonly T[],
  currentId?: string | null
): T[] {
  return properties.filter((p) => !isInactiveProperty(p) || p.id === currentId);
}

export type PropertyEntryState = 'ok' | 'inactive' | 'not_found';

export interface PropertyEntryCheck {
  state: PropertyEntryState;
  name: string | null;
}

/**
 * For routes that write with the service role: look up the given properties among the user's own
 * and say whether a new entry may go on each. A property that isn't the user's (or doesn't exist)
 * is 'not_found'.
 */
export async function checkPropertiesForNewEntries(
  supabase: Pick<SupabaseClient, 'from'>,
  userId: string,
  propertyIds: readonly string[]
): Promise<Map<string, PropertyEntryCheck>> {
  const requested = [...new Set(propertyIds.filter((id) => typeof id === 'string' && id !== ''))];
  const result = new Map<string, PropertyEntryCheck>(requested.map((id) => [id, { state: 'not_found', name: null }]));
  // Anything that isn't a UUID can't be a property id (and would make the query fail).
  const ids = requested.filter((id) => UUID_RE.test(id));
  if (ids.length === 0) return result;

  const { data, error } = await supabase
    .from('properties')
    .select('id, name, status')
    .eq('user_id', userId)
    .in('id', ids);
  if (error) throw error;

  for (const row of (data ?? []) as { id: string; name: string | null; status: string | null }[]) {
    result.set(row.id, { state: isInactiveProperty(row) ? 'inactive' : 'ok', name: row.name });
  }
  return result;
}
