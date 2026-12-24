import type { SupabaseClient } from '@supabase/supabase-js';
import { fetchAll } from '@/lib/fetch-all';

/** Status words that mean the stay isn't happening. Any other status is left to each provider's own rules. */
export function isCancelledStatus(status: unknown): boolean {
  return typeof status === 'string' && /cancel|declin|denied|expired|not[ _-]?accepted/i.test(status);
}

/**
 * Revenue amounts for a provider that reports what the host is paid, with the platform's fee
 * already taken out. HostFi stores the booking before the fee in `amount`, so add the fee back;
 * saving the payout there made reports take the fee out twice. Some providers send fees as negatives.
 */
export function amountsFromPayout(payout: number, fee: number) {
  const platform_fee = Math.abs(fee);
  // No payout means the provider sent no figures, not that the booking was worth its fee.
  const amount = payout ? Math.round((payout + platform_fee) * 100) / 100 : 0;
  return { amount, platform_fee, payout_amount: payout };
}

type RevenueRow = {
  property_id: string;
  amount: number;
  date: string;
  check_in: string | null;
  check_out: string | null;
} & Record<string, unknown>;

export type SyncedBooking =
  | { id: string; state: 'active'; row: RevenueRow; onImported?: () => Promise<void> }
  | { id: string; state: 'cancelled'; onRemoved?: () => Promise<void> }
  | { id: string; state: 'skip'; reason: string };

export interface BookingSyncResult {
  imported: number;
  updated: number;
  removed: number;
  skipped: number;
  total: number;
  skipReasons: Record<string, number>;
}

/** Fields a sync refreshes on a booking it already imported. Notes, property and payout date stay the host's. */
const REFRESHED = [
  'amount', 'platform_fee', 'payout_amount', 'platform', 'date', 'check_in', 'check_out', 'nights', 'guest_name', 'description', 'confirmation_code',
];

/**
 * Bring the user's revenue in line with the bookings a provider returned: add new ones, refresh
 * ones that changed, and remove cancelled ones.
 *
 * Hosts can correct a synced booking by hand, and this runs every day, so a booking is refreshed
 * only when its dates changed or it had no amount yet. `overwrite` (the "Re-import" button)
 * refreshes everything. A booking missing from `bookings` is never removed: providers return a
 * limited date range.
 */
export async function saveBookings(
  supabase: SupabaseClient,
  userId: string,
  idColumn: string,
  bookings: SyncedBooking[],
  { overwrite = false } = {}
): Promise<BookingSyncResult> {
  type Existing = { id: string; amount: number; check_in: string | null; check_out: string | null } & Record<string, unknown>;
  const { rows } = await fetchAll<Existing>((from, to) => supabase
    .from('revenue')
    .select(`id, amount, check_in, check_out, ${idColumn}`)
    .eq('user_id', userId)
    .not(idColumn, 'is', null)
    .order('id')
    .range(from, to) as unknown as PromiseLike<{ data: Existing[] | null; error: { message: string } | null }>);
  const existing = new Map(rows.map(r => [String(r[idColumn]), r]));

  const result: BookingSyncResult = { imported: 0, updated: 0, removed: 0, skipped: 0, total: bookings.length, skipReasons: {} };
  const skip = (reason: string) => {
    result.skipped++;
    result.skipReasons[reason] = (result.skipReasons[reason] ?? 0) + 1;
  };
  const failed = (what: string, id: string, message: string) => {
    console.error(`Booking ${what} failed (${idColumn} ${id}):`, message);
    skip('db_error');
  };

  const seen = new Set<string>();
  for (const booking of bookings) {
    // A booking can appear on two pages if one is added while we read them.
    if (seen.has(booking.id)) { skip('repeated'); continue; }
    seen.add(booking.id);

    const current = existing.get(booking.id);
    if (booking.state === 'skip') { skip(booking.reason); continue; }

    if (booking.state === 'cancelled') {
      if (!current) { skip('cancelled'); continue; }
      const { error } = await supabase.from('revenue').delete().eq('user_id', userId).eq(idColumn, booking.id);
      if (error) { failed('removal', booking.id, error.message); continue; }
      result.removed++;
      await booking.onRemoved?.();
      continue;
    }

    const { row } = booking;
    if (!current) {
      const { error } = await supabase.from('revenue').insert({ user_id: userId, ...row });
      if (error) { failed('import', booking.id, error.message); continue; }
      result.imported++;
      await booking.onImported?.();
      continue;
    }

    const datesChanged = Boolean(row.check_in && row.check_out)
      && (row.check_in !== current.check_in || row.check_out !== current.check_out);
    const amountArrived = Number(current.amount) === 0 && row.amount > 0;
    if (!overwrite && !datesChanged && !amountArrived) { skip('already_exists'); continue; }

    const update = Object.fromEntries(REFRESHED.filter(f => row[f] !== undefined).map(f => [f, row[f]]));
    // A missing amount is a gap in the provider's answer, not a free stay.
    if (row.amount === 0) { delete update.amount; delete update.platform_fee; delete update.payout_amount; }
    const { error } = await supabase.from('revenue').update(update).eq('id', current.id).eq('user_id', userId);
    if (error) failed('update', booking.id, error.message);
    else result.updated++;
  }
  return result;
}

/** HostFi property id for each provider listing id. Throws if it can't be read. */
export async function loadPropertyMap(supabase: SupabaseClient, userId: string, idColumn: string): Promise<Map<string, string>> {
  const { data, error } = await supabase
    .from('properties')
    .select(`id, ${idColumn}`)
    .eq('user_id', userId)
    .not(idColumn, 'is', null);
  if (error) throw new Error(`Could not read properties: ${error.message}`);
  const rows = (data ?? []) as unknown as Record<string, string>[];
  return new Map(rows.map(p => [String(p[idColumn]), p.id]));
}
