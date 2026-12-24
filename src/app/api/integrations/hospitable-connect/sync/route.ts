/**
 * POST /api/integrations/hospitable-connect/sync - Sync listings and reservations
 * 
 * Supports both user auth and cron auth.
 * Property selection: dryRun=true returns list, dryRun=false imports selected.
 */

import { NextRequest, NextResponse } from 'next/server';
import {
  getServiceClient,
  resolveSyncUserId,
  getUserPropertyAllowance,
  reconcileBillingAfterPmsImport,
  isPropertyLimitError,
  markPmsSynced,
} from '@/lib/integrations/pms-route-helpers';
import {
  fetchListings,
  fetchReservations,
  fetchChannels,
  mapListingToProperty,
  mapReservationToRevenue,
  extractExpenses,
  type HospitableConnectListing,
  type HospitableConnectReservation,
} from '@/lib/integrations/hospitable-connect';
import { removeBookingTaxExpense } from '@/lib/integrations/booking-taxes';
import { isCancelledStatus, loadPropertyMap, saveBookings, type BookingSyncResult, type SyncedBooking } from '@/lib/integrations/booking-sync';

export async function POST(request: NextRequest) {
  try {
    // Support both user auth and cron auth
    const resolved = await resolveSyncUserId(request);
    if ('response' in resolved) return resolved.response;
    const userId = resolved.userId;

    const supabase = getServiceClient();
    if (!supabase) {
      return NextResponse.json({ error: 'Not configured' }, { status: 500 });
    }

    // Get connection record
    const { data: connection } = await supabase
      .from('integration_connections')
      .select('id, metadata, status, active')
      .eq('user_id', userId)
      .eq('provider', 'hospitable_connect')
      .single();

    if (!connection || (!connection.active && connection.status !== 'connected')) {
      return NextResponse.json({ error: 'Hospitable Connect not connected' }, { status: 400 });
    }

    const customerId = connection.metadata?.hospitable_connect_customer_id as string;
    if (!customerId) {
      return NextResponse.json({ error: 'Customer ID not found' }, { status: 400 });
    }

    // Get user's plan for property limits
    const allowance = await getUserPropertyAllowance(supabase, userId);
    const propertyLimit = allowance.max;

    const body = await request.json().catch(() => ({ type: 'all' }));
    const syncType = body.type || 'all';
    const dryRun = body.dryRun === true;
    const force = body.force === true;
    const selectedListingIds: string[] | null = body.selectedPropertyIds || null;

    const results: {
      listings?: {
        imported: number;
        updated: number;
        total: number;
        skipped: number;
        properties?: { id: string; name: string; address?: string }[];
      };
      reservations?: Partial<BookingSyncResult>;
      expenses?: { imported: number };
      limitReached?: boolean;
      channels?: { platform: string; name?: string | null }[];
    } = {};

    // Fetch channels first (useful for UI to show connected platforms)
    if (syncType === 'all' || syncType === 'channels') {
      try {
        const channels = await fetchChannels(customerId);
        results.channels = channels.map(c => ({ platform: c.platform, name: c.name }));
      } catch (error) {
        console.warn('Failed to fetch channels:', error);
      }
    }

    if (syncType === 'listings' || syncType === 'all') {
      // Fetch all listings from Hospitable Connect
      const allListings: HospitableConnectListing[] = await fetchListings(customerId);

      // Dry run: return property list for selection UI
      if (dryRun) {
        results.listings = {
          imported: 0,
          updated: 0,
          total: allListings.length,
          skipped: 0,
          properties: allListings.map(l => ({
            id: l.id,
            name: l.public_name || l.private_name || 'Unnamed Property',
            address: [l.address?.street, l.address?.city, l.address?.state]
              .filter(Boolean)
              .join(', ') || undefined,
          })),
        };
        return NextResponse.json({ success: true, results });
      }

      // Filter to selected listings if provided
      const listingsToSync = selectedListingIds
        ? allListings.filter(l => selectedListingIds.includes(l.id))
        : allListings;

      // Get existing properties for this user with Hospitable Connect IDs
      const { data: existingProps } = await supabase
        .from('properties')
        .select('id, hospitable_connect_listing_id')
        .eq('user_id', userId)
        .not('hospitable_connect_listing_id', 'is', null);

      const existingMap = new Map(
        (existingProps || []).map(p => [p.hospitable_connect_listing_id, p.id])
      );

      const { count: currentPropertyCount } = await supabase
        .from('properties')
        .select('*', { count: 'exact', head: true })
        .eq('user_id', userId);

      let currentCount = currentPropertyCount || 0;
      let imported = 0;
      let updated = 0;
      let skippedDueToLimit = 0;

      for (const listing of listingsToSync) {
        const mapped = mapListingToProperty(listing);
        const existingId = existingMap.get(listing.id);

        if (existingId) {
          // Update existing property
          await supabase
            .from('properties')
            .update({
              name: mapped.name,
              address_line1: mapped.address_line1,
              city: mapped.city,
              state: mapped.state,
              zip: mapped.zip,
              status: mapped.status,
            })
            .eq('id', existingId);
          updated++;
        } else {
          // Check plan limit before inserting
          if (currentCount >= propertyLimit) {
            skippedDueToLimit++;
            continue;
          }

          const { error } = await supabase
            .from('properties')
            .insert({ user_id: userId, ...mapped });

          if (!error) {
            imported++;
            currentCount++;
          } else if (isPropertyLimitError(error)) {
            skippedDueToLimit++;
          } else {
            console.error('Hospitable Connect property import error:', error.message);
          }
        }
      }

      await reconcileBillingAfterPmsImport(supabase, userId, allowance);
      results.listings = { imported, updated, total: listingsToSync.length, skipped: skippedDueToLimit };
      if (skippedDueToLimit > 0) {
        results.limitReached = true;
      }
    }

    if (syncType === 'reservations' || syncType === 'all') {
      const propertyMap = await loadPropertyMap(supabase, userId, 'hospitable_connect_listing_id');
      const selected = selectedListingIds ? new Set<string>(selectedListingIds) : null;

      if (propertyMap.size === 0) {
        results.reservations = { imported: 0, skipped: 0, total: 0 };
      } else {
        const allReservations: HospitableConnectReservation[] = await fetchReservations(customerId);
        let expenseImported = 0;

        const toBooking = (reservation: HospitableConnectReservation): SyncedBooking => {
          const id = String(reservation.id);
          const listingId = String((reservation.listing_id || reservation.listing?.id) ?? '');
          const propertyId = propertyMap.get(listingId);
          if (selected && !selected.has(listingId)) return { id, state: 'skip', reason: 'not_selected' };
          if (isCancelledStatus(reservation.status)) {
            return { id, state: 'cancelled', onRemoved: () => removeBookingTaxExpense(supabase, userId, reservation.platform_id || id) };
          }
          if (!propertyId) return { id, state: 'skip', reason: 'no_matching_property' };
          return {
            id,
            state: 'active',
            row: mapReservationToRevenue(reservation, propertyId),
            // A newly imported stay brings its host-side taxes as expenses
            onImported: async () => {
              for (const expense of extractExpenses(reservation, propertyId)) {
                const { error } = await supabase.from('expenses').insert({ user_id: userId, ...expense });
                if (error) console.warn('Hospitable Connect expense insert error:', error.message);
                else expenseImported++;
              }
            },
          };
        };
        results.reservations = await saveBookings(supabase, userId, 'hospitable_connect_reservation_id', allReservations.map(toBooking), { overwrite: force });
        results.expenses = { imported: expenseImported };
      }
    }

    // Update last synced timestamp
    await markPmsSynced(supabase, userId, 'hospitable_connect');

    return NextResponse.json({ success: true, results });
  } catch (error) {
    if (error instanceof NextResponse) return error;
    console.error('Hospitable Connect sync error:', error);
    return NextResponse.json({ error: 'Sync failed' }, { status: 500 });
  }
}
