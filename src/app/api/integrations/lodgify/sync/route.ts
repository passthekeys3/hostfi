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
  getProperties,
  getReservations,
  mapPropertyToHostFi,
  mapReservationToRevenue,
  type LodgifyProperty,
  type LodgifyReservation,
} from '@/lib/integrations/lodgify';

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

    const loaded = await loadPmsCredentials(supabase, userId, 'lodgify', 'Lodgify');
    if ('response' in loaded) return loaded.response;
    const rawCreds = loaded.rawCreds;
    const { api_key } = rawCreds as { api_key: string };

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
      let allProperties: LodgifyProperty[] = [];
      let page = 1;
      const size = 50;
      const maxPages = 100; // Safety cap: 5000 properties max

      while (page <= maxPages) {
        const { properties } = await getProperties(api_key, { page, size });
        allProperties = allProperties.concat(properties);
        if (properties.length < size) break;
        page++;
      }

      // Dry run: return property list for selection UI
      if (dryRun) {
        results.listings = {
          imported: 0, updated: 0, total: allProperties.length, skipped: 0,
          properties: allProperties.map(p => {
            const addr = p.address || {};
            return {
              id: String(p.id),
              name: p.name || 'Unnamed Property',
              address: [addr.street || p.street, addr.city || p.city, addr.state || p.state].filter(Boolean).join(', ') || undefined,
            };
          }),
        };
        return NextResponse.json({ success: true, results });
      }

      const propertiesToSync = selectedPropertyIds
        ? allProperties.filter(p => selectedPropertyIds.includes(String(p.id)))
        : allProperties;

      const { data: existingProps } = await supabase.from('properties')
        .select('id, lodgify_property_id').eq('user_id', userId).not('lodgify_property_id', 'is', null);
      const existingMap = new Map((existingProps || []).map(p => [p.lodgify_property_id, p.id]));

      const { count: currentPropertyCount } = await supabase.from('properties')
        .select('*', { count: 'exact', head: true }).eq('user_id', userId);

      let currentCount = currentPropertyCount || 0;
      let imported = 0, updated = 0, skippedDueToLimit = 0;

      for (const property of propertiesToSync) {
        const mapped = mapPropertyToHostFi(property);
        const existingId = existingMap.get(String(property.id));
        if (existingId) {
          await supabase.from('properties').update({
            name: mapped.name,
            address_line1: mapped.address_line1,
            city: mapped.city,
            state: mapped.state,
            zip: mapped.zip,
            status: mapped.status,
          }).eq('id', existingId);
          updated++;
        } else {
          if (currentCount >= propertyLimit) { skippedDueToLimit++; continue; }
          const { error } = await supabase.from('properties').insert({ user_id: userId, ...mapped });
          if (!error) { imported++; currentCount++; }
          else if (isPropertyLimitError(error)) skippedDueToLimit++;
          else console.error('Lodgify import error:', error.message);
        }
      }
      await reconcileBillingAfterPmsImport(supabase, userId, allowance, imported);
      results.listings = { imported, updated, total: propertiesToSync.length, skipped: skippedDueToLimit };
      if (skippedDueToLimit > 0) results.limitReached = true;
    }

    if (syncType === 'reservations' || syncType === 'all') {
      const { data: props } = await supabase.from('properties')
        .select('id, lodgify_property_id').eq('user_id', userId).not('lodgify_property_id', 'is', null);
      const propertyMap = new Map((props || []).map(p => [p.lodgify_property_id, p.id]));

      const relevantPropertyIds = selectedPropertyIds ? new Set(selectedPropertyIds) : null;

      if (propertyMap.size > 0) {
        const { data: existing } = await supabase.from('revenue')
          .select('lodgify_reservation_id').eq('user_id', userId).not('lodgify_reservation_id', 'is', null);
        const existingIds = new Set((existing || []).map(r => r.lodgify_reservation_id));

        let allReservations: LodgifyReservation[] = [];
        let page = 1;
        const size = 50;
        const maxPages = 200; // Safety cap: 10000 reservations max

        while (page <= maxPages) {
          const { reservations } = await getReservations(api_key, { page, size });
          allReservations = allReservations.concat(reservations);
          if (reservations.length < size) break;
          page++;
        }

        let imported = 0, skipped = 0;
        for (const res of allReservations) {
          if (existingIds.has(String(res.id))) { skipped++; continue; }
          if (relevantPropertyIds && !relevantPropertyIds.has(String(res.property_id))) { skipped++; continue; }
          const propertyId = propertyMap.get(String(res.property_id));
          if (!propertyId) { skipped++; continue; }
          // Skip cancelled reservations
          if (res.status === 'cancelled' || res.status === 'declined') { skipped++; continue; }
          const mapped = mapReservationToRevenue(res, propertyId);
          const { error } = await supabase.from('revenue').insert({ user_id: userId, ...mapped });
          if (!error) imported++; else skipped++;
        }
        results.reservations = { imported, skipped, total: allReservations.length };
      } else {
        results.reservations = { imported: 0, skipped: 0, total: 0 };
      }
    }

    await markPmsSynced(supabase, userId, 'lodgify');
    return NextResponse.json({ success: true, results });
  } catch (error) {
    if (error instanceof NextResponse) return error;
    console.error('Lodgify sync error:', error);
    if (syncUserId && isCredentialRejection(error)) {
      const svc = getServiceClient();
      if (svc) await markPmsNeedsReconnect(svc, syncUserId, 'lodgify');
      return NextResponse.json({ error: 'Lodgify rejected the saved API key. Please reconnect.', reconnect: true }, { status: 401 });
    }
    return NextResponse.json({ error: 'Sync failed' }, { status: 500 });
  }
}
