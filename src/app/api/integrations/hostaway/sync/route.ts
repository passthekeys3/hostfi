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
  getHostawayToken,
  getListings,
  getReservations,
  mapListingToProperty,
  mapReservationToRevenue,
  type HostawayListing,
  type HostawayReservation,
} from '@/lib/integrations/hostaway';

export async function POST(request: NextRequest) {
  let syncUserId: string | null = null;
  try {
    // Support cron-triggered sync (X-Cron-User-Id header)
    const resolved = await resolveSyncUserId(request);
    if ('response' in resolved) return resolved.response;
    const userId = resolved.userId;
    syncUserId = userId;

    const supabase = getServiceClient();
    if (!supabase) return NextResponse.json({ error: 'Not configured' }, { status: 500 });

    const loaded = await loadPmsCredentials(supabase, userId, 'hostaway', 'Hostaway');
    if ('response' in loaded) return loaded.response;
    const rawCreds = loaded.rawCreds;
    const { account_id, api_key } = rawCreds as { account_id: string; api_key: string };
    const token = await getHostawayToken(account_id, api_key);

    const allowance = await getUserPropertyAllowance(supabase, userId);
    const propertyLimit = allowance.max;

    const body = await request.json().catch(() => ({ type: 'all' }));
    const syncType = body.type || 'all';
    const dryRun = body.dryRun === true;
    const selectedPropertyIds: string[] | null = body.selectedPropertyIds || null;

    const results: {
      listings?: {
        imported: number; updated: number; total: number; skipped: number;
        properties?: { id: string; name: string; address?: string }[];
      };
      reservations?: { imported: number; skipped: number; total: number };
      limitReached?: boolean;
    } = {};

    if (syncType === 'listings' || syncType === 'all') {
      let allListings: HostawayListing[] = [];
      let offset = 0;
      const limit = 100;

      while (true) {
        const { listings } = await getListings(token, { limit, offset });
        allListings = allListings.concat(listings);
        if (listings.length < limit) break;
        offset += limit;
      }

      // Dry run: return property list for selection UI
      if (dryRun) {
        results.listings = {
          imported: 0, updated: 0, total: allListings.length, skipped: 0,
          properties: allListings.map(l => ({
            id: String(l.id),
            name: l.name || 'Unnamed Listing',
            address: [l.address, l.city, l.state].filter(Boolean).join(', ') || undefined,
          })),
        };
        return NextResponse.json({ success: true, results });
      }

      const listingsToSync = selectedPropertyIds
        ? allListings.filter(l => selectedPropertyIds.includes(String(l.id)))
        : allListings;

      const { data: existingProps } = await supabase.from('properties')
        .select('id, hostaway_listing_id').eq('user_id', userId).not('hostaway_listing_id', 'is', null);
      const existingMap = new Map((existingProps || []).map(p => [p.hostaway_listing_id, p.id]));

      const { count: currentPropertyCount } = await supabase.from('properties')
        .select('*', { count: 'exact', head: true }).eq('user_id', userId);

      let currentCount = currentPropertyCount || 0;
      let imported = 0, updated = 0, skippedDueToLimit = 0;

      for (const listing of listingsToSync) {
        const mapped = mapListingToProperty(listing);
        const existingId = existingMap.get(String(listing.id));
        if (existingId) {
          await supabase.from('properties').update({ name: mapped.name, address_line1: mapped.address_line1, city: mapped.city, state: mapped.state, zip: mapped.zip, status: mapped.status }).eq('id', existingId);
          updated++;
        } else {
          if (currentCount >= propertyLimit) { skippedDueToLimit++; continue; }
          const { error } = await supabase.from('properties').insert({ user_id: userId, ...mapped });
          if (!error) { imported++; currentCount++; }
          else if (isPropertyLimitError(error)) skippedDueToLimit++;
          else console.error('Hostaway import error:', error.message);
        }
      }
      await reconcileBillingAfterPmsImport(supabase, userId, allowance, imported);
      results.listings = { imported, updated, total: listingsToSync.length, skipped: skippedDueToLimit };
      if (skippedDueToLimit > 0) results.limitReached = true;
    }

    if (syncType === 'reservations' || syncType === 'all') {
      const { data: props } = await supabase.from('properties').select('id, hostaway_listing_id').eq('user_id', userId).not('hostaway_listing_id', 'is', null);
      const propertyMap = new Map((props || []).map(p => [p.hostaway_listing_id, p.id]));

      const relevantListingIds = selectedPropertyIds ? new Set(selectedPropertyIds) : null;

      if (propertyMap.size > 0) {
        const { data: existing } = await supabase.from('revenue').select('hostaway_reservation_id').eq('user_id', userId).not('hostaway_reservation_id', 'is', null);
        const existingIds = new Set((existing || []).map(r => r.hostaway_reservation_id));

        let allReservations: HostawayReservation[] = [];
        let offset = 0;
        const limit = 100;

        while (true) {
          const { reservations } = await getReservations(token, { limit, offset });
          allReservations = allReservations.concat(reservations);
          if (reservations.length < limit) break;
          offset += limit;
        }

        let imported = 0, skipped = 0;
        for (const res of allReservations) {
          if (existingIds.has(String(res.id))) { skipped++; continue; }
          if (relevantListingIds && !relevantListingIds.has(String(res.listingMapId))) { skipped++; continue; }
          const propertyId = propertyMap.get(String(res.listingMapId));
          if (!propertyId || !['confirmed', 'new', 'modified'].includes(res.status)) { skipped++; continue; }
          const mapped = mapReservationToRevenue(res, propertyId);
          const { error } = await supabase.from('revenue').insert({ user_id: userId, ...mapped });
          if (!error) imported++; else skipped++;
        }
        results.reservations = { imported, skipped, total: allReservations.length };
      } else {
        results.reservations = { imported: 0, skipped: 0, total: 0 };
      }
    }

    await markPmsSynced(supabase, userId, 'hostaway');
    return NextResponse.json({ success: true, results });
  } catch (error) {
    if (error instanceof NextResponse) return error;
    console.error('Hostaway sync error:', error);
    if (syncUserId && isCredentialRejection(error)) {
      const svc = getServiceClient();
      if (svc) await markPmsNeedsReconnect(svc, syncUserId, 'hostaway');
      return NextResponse.json({ error: 'Hostaway rejected the saved credentials. Please reconnect.', reconnect: true }, { status: 401 });
    }
    return NextResponse.json({ error: 'Sync failed' }, { status: 500 });
  }
}
