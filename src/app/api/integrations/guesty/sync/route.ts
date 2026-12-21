import { NextRequest, NextResponse } from 'next/server';
import {
  getServiceClient,
  resolveSyncUserId,
  loadPmsCredentials,
  getUserPropertyAllowance,
  reconcileBillingAfterPmsImport,
  isPropertyLimitError,
  markPmsSynced,
  isCredentialRejection,
  markPmsNeedsReconnect,
} from '@/lib/integrations/pms-route-helpers';
import {
  getGuestyToken,
  getListings,
  getReservations,
  mapListingToProperty,
  mapReservationToRevenue, GUESTY_CONFIRMED,
  type GuestyListing,
  type GuestyReservation,
} from '@/lib/integrations/guesty';
import { isCancelledStatus, loadPropertyMap, saveBookings, type BookingSyncResult, type SyncedBooking } from '@/lib/integrations/booking-sync';

export async function POST(request: NextRequest) {
  try {
    // Support cron-triggered sync (X-Cron-User-Id header)
    const resolved = await resolveSyncUserId(request);
    if ('response' in resolved) return resolved.response;
    const userId = resolved.userId;

    const supabase = getServiceClient();
    if (!supabase) return NextResponse.json({ error: 'Not configured' }, { status: 500 });

    const loaded = await loadPmsCredentials(supabase, userId, 'guesty', 'Guesty');
    if ('response' in loaded) return loaded.response;
    const rawCreds = loaded.rawCreds;
    const { client_id, client_secret } = rawCreds as { client_id: string; client_secret: string };

    let guestyToken: string;
    try {
      guestyToken = await getGuestyToken(client_id, client_secret);
    } catch (error) {
      console.error('Guesty authentication failed:', error);
      // A rejected client id or secret will not fix itself: stop the daily retry and ask the host to reconnect.
      if (isCredentialRejection(error)) await markPmsNeedsReconnect(supabase, userId, 'guesty');
      return NextResponse.json({ error: 'Guesty authentication failed. Please reconnect.', reconnect: true }, { status: 401 });
    }

    const allowance = await getUserPropertyAllowance(supabase, userId);
    const propertyLimit = allowance.max;

    const body = await request.json().catch(() => ({ type: 'all' }));
    const syncType = body.type || 'all';
    const dryRun = body.dryRun === true;
    const force = body.force === true;
    const selectedPropertyIds: string[] | null = body.selectedPropertyIds || null;

    const results: {
      listings?: {
        imported: number; updated: number; total: number; skipped: number;
        properties?: { id: string; name: string; address?: string }[];
      };
      reservations?: Partial<BookingSyncResult>;
      limitReached?: boolean;
    } = {};

    if (syncType === 'listings' || syncType === 'all') {
      let allListings: GuestyListing[] = [];
      let skip = 0;
      const limit = 100;

      while (true) {
        const page = await getListings(limit, skip, guestyToken);
        allListings = allListings.concat(page.results);
        if (allListings.length >= page.count || page.results.length < limit) break;
        skip += limit;
      }

      // Dry run: return property list for selection UI
      if (dryRun) {
        results.listings = {
          imported: 0, updated: 0, total: allListings.length, skipped: 0,
          properties: allListings.map(l => ({
            id: l._id,
            name: l.title || l.nickname || 'Unnamed Listing',
            address: [l.address?.street, l.address?.city, l.address?.state].filter(Boolean).join(', ') || undefined,
          })),
        };
        return NextResponse.json({ success: true, results });
      }

      // Filter to selected if provided
      const listingsToSync = selectedPropertyIds
        ? allListings.filter(l => selectedPropertyIds.includes(l._id))
        : allListings;

      const { data: existingProps } = await supabase.from('properties')
        .select('id, guesty_listing_id').eq('user_id', userId).not('guesty_listing_id', 'is', null);
      const existingMap = new Map((existingProps || []).map(p => [p.guesty_listing_id, p.id]));

      const { count: currentPropertyCount } = await supabase.from('properties')
        .select('*', { count: 'exact', head: true }).eq('user_id', userId);

      let currentCount = currentPropertyCount || 0;
      let imported = 0, updated = 0, skippedDueToLimit = 0;

      for (const listing of listingsToSync) {
        const mapped = mapListingToProperty(listing);
        const existingId = existingMap.get(listing._id);
        if (existingId) {
          await supabase.from('properties').update({
            name: mapped.name, address_line1: mapped.address_line1, city: mapped.city,
            state: mapped.state, zip: mapped.zip, bedrooms: mapped.bedrooms,
            bathrooms: mapped.bathrooms, status: mapped.status,
          }).eq('id', existingId);
          updated++;
        } else {
          if (currentCount >= propertyLimit) { skippedDueToLimit++; continue; }
          const { error: insertError } = await supabase.from('properties').insert({ user_id: userId, ...mapped });
          if (!insertError) { imported++; currentCount++; }
          else if (isPropertyLimitError(insertError)) skippedDueToLimit++;
          else console.error('Failed to import listing:', listing._id, insertError.message);
        }
      }

      await reconcileBillingAfterPmsImport(supabase, userId, allowance);
      results.listings = { imported, updated, total: listingsToSync.length, skipped: skippedDueToLimit };
      if (skippedDueToLimit > 0) results.limitReached = true;
    }

    if (syncType === 'reservations' || syncType === 'all') {
      const propertyMap = await loadPropertyMap(supabase, userId, 'guesty_listing_id');
      const selected = selectedPropertyIds ? new Set<string>(selectedPropertyIds) : null;

      if (propertyMap.size === 0) {
        results.reservations = { imported: 0, skipped: 0, total: 0 };
      } else {
        let allReservations: GuestyReservation[] = [];
        let skip = 0;
        const limit = 25;

        while (true) {
          const page = await getReservations({ limit, skip, token: guestyToken });
          allReservations = allReservations.concat(page.results);
          if (allReservations.length >= page.count || page.results.length < limit) break;
          skip += limit;
        }

        const toBooking = (reservation: GuestyReservation): SyncedBooking => {
          const id = String(reservation._id);
          const listingId = String(reservation.listingId ?? '');
          const propertyId = propertyMap.get(listingId);
          if (selected && !selected.has(listingId)) return { id, state: 'skip', reason: 'not_selected' };
          if (isCancelledStatus(reservation.status)) return { id, state: 'cancelled' };
          if (!propertyId) return { id, state: 'skip', reason: 'no_matching_property' };
          if (!GUESTY_CONFIRMED.includes(reservation.status)) return { id, state: 'skip', reason: 'not_confirmed' };
          return { id, state: 'active', row: mapReservationToRevenue(reservation, propertyId) };
        };
        results.reservations = await saveBookings(supabase, userId, 'guesty_reservation_id', allReservations.map(toBooking), { overwrite: force });
      }
    }

    await markPmsSynced(supabase, userId, 'guesty');

    return NextResponse.json({ success: true, results });
  } catch (error) {
    if (error instanceof NextResponse) return error;
    console.error('Guesty sync error:', error);
    return NextResponse.json({ error: 'Sync failed' }, { status: 500 });
  }
}
