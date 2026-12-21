import { NextRequest, NextResponse } from 'next/server';
import { authenticateRequest } from '@/lib/auth';
import {
  getServiceClient,
  loadPmsCredentials,
  getUserPropertyAllowance,
  reconcileBillingAfterPmsImport,
  isPropertyLimitError,
  markPmsSynced,
} from '@/lib/integrations/pms-route-helpers';
import {
  getProperties,
  getBookings,
  mapPropertyToHostFi,
  mapBookingToRevenue,
  authFromCredentials,
  type OwnerRezProperty,
  type OwnerRezBooking,
} from '@/lib/integrations/ownerrez';
import { isCancelledStatus, loadPropertyMap, saveBookings, type BookingSyncResult, type SyncedBooking } from '@/lib/integrations/booking-sync';

export async function POST(request: NextRequest) {
  try {
    const session = await authenticateRequest();
    if (!session.authenticated) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const supabase = getServiceClient();
    if (!supabase) return NextResponse.json({ error: 'Not configured' }, { status: 500 });

    // Try both status='connected' and active=true for backwards compatibility
    const loaded = await loadPmsCredentials(supabase, session.userId, 'ownerrez', 'OwnerRez');
    if ('response' in loaded) return loaded.response;
    const rawCreds = loaded.rawCreds;
    const auth = authFromCredentials(rawCreds);

    // Get user's plan for property limits
    const allowance = await getUserPropertyAllowance(supabase, session.userId);
    const propertyLimit = allowance.max;

    const body = await request.json().catch(() => ({ type: 'all' }));
    const syncType = body.type || 'all';
    const dryRun = body.dryRun === true;
    const force = body.force === true;
    const selectedPropertyIds: string[] | null = body.selectedPropertyIds || null;

    const results: {
      listings?: {
        imported: number;
        updated: number;
        total: number;
        skipped: number;
        properties?: { id: string; name: string; address?: string }[];
      };
      reservations?: Partial<BookingSyncResult>;
      limitReached?: boolean;
    } = {};

    if (syncType === 'listings' || syncType === 'all') {
      // Paginate through all properties
      let allProperties: OwnerRezProperty[] = [];
      let page = 1;
      const pageSize = 50;

      while (true) {
        const result = await getProperties(auth, { page, page_size: pageSize });
        allProperties = allProperties.concat(result.items);
        if (!result.has_more || result.items.length < pageSize) break;
        page++;
      }

      // Dry run: just return the property list for selection UI
      if (dryRun) {
        results.listings = {
          imported: 0, updated: 0, total: allProperties.length, skipped: 0,
          properties: allProperties.map(p => ({
            id: String(p.id),
            name: p.name || 'Unnamed Property',
            address: [p.address?.street1, p.address?.city, p.address?.state].filter(Boolean).join(', ') || undefined,
          })),
        };
        return NextResponse.json({ success: true, results });
      }

      // Filter to selected properties if provided
      const propertiesToSync = selectedPropertyIds
        ? allProperties.filter(p => selectedPropertyIds.includes(String(p.id)))
        : allProperties;

      const { data: existingProps } = await supabase.from('properties')
        .select('id, ownerrez_property_id').eq('user_id', session.userId).not('ownerrez_property_id', 'is', null);
      const existingMap = new Map((existingProps || []).map(p => [p.ownerrez_property_id, p.id]));

      const { count: currentPropertyCount } = await supabase
        .from('properties')
        .select('*', { count: 'exact', head: true })
        .eq('user_id', session.userId);

      let currentCount = currentPropertyCount || 0;
      let imported = 0, updated = 0, skippedDueToLimit = 0;

      for (const prop of propertiesToSync) {
        const mapped = mapPropertyToHostFi(prop);
        const existingId = existingMap.get(String(prop.id));
        if (existingId) {
          await supabase.from('properties').update({ name: mapped.name, address_line1: mapped.address_line1, city: mapped.city, state: mapped.state, zip: mapped.zip, status: mapped.status }).eq('id', existingId);
          updated++;
        } else {
          if (currentCount >= propertyLimit) {
            skippedDueToLimit++;
            continue;
          }
          const { error } = await supabase.from('properties').insert({ user_id: session.userId, ...mapped });
          if (!error) {
            imported++;
            currentCount++;
          } else if (isPropertyLimitError(error)) {
            skippedDueToLimit++;
          } else {
            console.error('OwnerRez import error:', error.message);
          }
        }
      }
      await reconcileBillingAfterPmsImport(supabase, session.userId, allowance);
      results.listings = { imported, updated, total: propertiesToSync.length, skipped: skippedDueToLimit };
      if (skippedDueToLimit > 0) {
        results.limitReached = true;
      }
    }

    if (syncType === 'reservations' || syncType === 'all') {
      const propertyMap = await loadPropertyMap(supabase, session.userId, 'ownerrez_property_id');
      const selected = selectedPropertyIds ? new Set<string>(selectedPropertyIds) : null;

      if (propertyMap.size === 0) {
        results.reservations = { imported: 0, skipped: 0, total: 0 };
      } else {
        let allBookings: OwnerRezBooking[] = [];
        let page = 1;
        const pageSize = 50;

        while (true) {
          const result = await getBookings(auth, { page, page_size: pageSize });
          allBookings = allBookings.concat(result.items);
          if (!result.has_more || result.items.length < pageSize) break;
          page++;
        }

        const toBooking = (booking: OwnerRezBooking): SyncedBooking => {
          const id = String(booking.id);
          if (booking.is_block) return { id, state: 'skip', reason: 'is_block' };
          const listingId = String(booking.property_id ?? '');
          const propertyId = propertyMap.get(listingId);
          if (selected && !selected.has(listingId)) return { id, state: 'skip', reason: 'not_selected' };
          if (isCancelledStatus(booking.status)) return { id, state: 'cancelled' };
          if (!propertyId) return { id, state: 'skip', reason: 'no_matching_property' };
          return { id, state: 'active', row: mapBookingToRevenue(booking, propertyId) };
        };
        results.reservations = await saveBookings(supabase, session.userId, 'ownerrez_booking_id', allBookings.map(toBooking), { overwrite: force });
      }
    }

    await markPmsSynced(supabase, session.userId, 'ownerrez');
    return NextResponse.json({ success: true, results });
  } catch (error) {
    if (error instanceof NextResponse) return error;
    console.error('OwnerRez sync error:', error);
    return NextResponse.json({ error: 'Sync failed' }, { status: 500 });
  }
}
