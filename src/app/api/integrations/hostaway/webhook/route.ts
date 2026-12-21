import { NextRequest, NextResponse } from 'next/server';
import { getServiceClient } from '@/lib/integrations/pms-route-helpers';
import { isCancelledStatus } from '@/lib/integrations/booking-sync';
import { resolveWebhookTargets } from '@/lib/integrations/webhook-targets';
import { readCredentials } from '@/lib/crypto';
import { createHmac } from 'crypto';
import {
  mapListingToProperty,
  mapReservationToRevenue,
  HOSTAWAY_CONFIRMED,
  type HostawayListing,
  type HostawayReservation,
} from '@/lib/integrations/hostaway';
import { insertPropertyWithBilling } from '@/lib/property-billing';

/**
 * Verify webhook authenticity using Hostaway's webhook secret (HMAC SHA256)
 * Hostaway sends the secret in X-Hostaway-Signature header
 */
function verifyWebhook(rawBody: string, signature: string | null): boolean {
  const secret = process.env.HOSTAWAY_WEBHOOK_SECRET;
  if (!secret) {
    console.error('Hostaway webhook: HOSTAWAY_WEBHOOK_SECRET not set');
    return false;
  }
  if (!signature) {
    console.error('Hostaway webhook: missing X-Hostaway-Signature header');
    return false;
  }
  const expected = createHmac('sha256', secret).update(rawBody).digest('hex');
  // Constant-time comparison
  if (expected.length !== signature.length) return false;
  let mismatch = 0;
  for (let i = 0; i < expected.length; i++) {
    mismatch |= expected.charCodeAt(i) ^ signature.charCodeAt(i);
  }
  return mismatch === 0;
}

/**
 * Hostaway Webhook Handler
 * POST /api/integrations/hostaway/webhook
 * 
 * Hostaway webhook payload format:
 * {
 *   event: "reservation_created" | "reservation_updated" | "reservation_cancelled" | "listing_created" | "listing_updated",
 *   data: { ...entity object... },
 *   account_id: number,
 *   timestamp: string
 * }
 */
export async function POST(request: NextRequest) {
  try {
    const rawBody = await request.text();
    const signature = request.headers.get('x-hostaway-signature');

    if (!verifyWebhook(rawBody, signature)) {
      console.error('Hostaway webhook: invalid signature');
      return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
    }

    const body = JSON.parse(rawBody);
    const supabase = getServiceClient();
    if (!supabase) {
      return NextResponse.json({ error: 'Not configured' }, { status: 500 });
    }

    const { event, data, account_id, timestamp } = body as {
      event: string;
      data: Record<string, unknown>;
      account_id?: number;
      timestamp?: string;
    };

    // Reject stale webhooks (older than 5 minutes) to prevent replay attacks
    if (timestamp) {
      const webhookTime = new Date(timestamp).getTime();
      if (Number.isFinite(webhookTime) && Math.abs(Date.now() - webhookTime) > 5 * 60 * 1000) {
        console.warn('Hostaway webhook: stale timestamp, possible replay attack');
        return NextResponse.json({ error: 'Stale webhook' }, { status: 401 });
      }
    }

    console.info(`Hostaway webhook: event=${event} account_id=${account_id}`);

    // Find the HostFi user(s) with this Hostaway account connected
    const { data: connections } = await supabase
      .from('integration_connections')
      .select('user_id, credentials, metadata')
      .eq('provider', 'hostaway')
      .eq('active', true);

    if (!connections || connections.length === 0) {
      return NextResponse.json({ received: true, note: 'No active connections' });
    }

    // Match the event's account. Unmatched events only reach connections with no account id
    // on file, and only for reservations and listings those hosts already track.
    const { connections: targetConnections, matched } = resolveWebhookTargets(
      connections, account_id, c => c.metadata?.account_id ?? readCredentials(c.credentials)?.account_id
    );

    // Process for each connected user
    for (const conn of targetConnections) {
      const hostfiUserId = conn.user_id;

      // --- RESERVATION EVENTS ---
      if (event.startsWith('reservation_')) {
        const reservation = data as unknown as HostawayReservation;
        const hostawayReservationId = String(reservation.id);

        if ((event === 'reservation_created' || event === 'reservation_updated') && !isCancelledStatus(reservation.status)) {
          // Find matching HostFi property by hostaway_listing_id
          const { data: prop } = await supabase
            .from('properties')
            .select('id')
            .eq('user_id', hostfiUserId)
            .eq('hostaway_listing_id', String(reservation.listingMapId))
            .single();

          if (!prop) continue; // Property not tracked in HostFi

          // Check if revenue entry already exists
          const { data: existing } = await supabase
            .from('revenue')
            .select('id')
            .eq('user_id', hostfiUserId)
            .eq('hostaway_reservation_id', hostawayReservationId)
            .single();

          const mapped = mapReservationToRevenue(reservation, prop.id);

          if (existing) {
            // Update existing revenue entry
            await supabase
              .from('revenue')
              .update({
                amount: mapped.amount,
                check_in: mapped.check_in,
                check_out: mapped.check_out,
                date: mapped.date,
                guest_name: mapped.guest_name,
                platform: mapped.platform,
                platform_fee: mapped.platform_fee,
                nights: mapped.nights,
                confirmation_code: mapped.confirmation_code,
              })
              .eq('id', existing.id);
          } else if (HOSTAWAY_CONFIRMED.includes(reservation.status)) {
            // Create new revenue entry (an inquiry or request isn't income yet)
            const { error } = await supabase
              .from('revenue')
              .insert({ user_id: hostfiUserId, ...mapped });
            if (error) {
              console.error(`Hostaway webhook: failed to create reservation ${hostawayReservationId}:`, error.message);
            }
          }
        } else if (event === 'reservation_cancelled' || isCancelledStatus(reservation.status)) {
          // Remove the revenue entry
          await supabase
            .from('revenue')
            .delete()
            .eq('user_id', hostfiUserId)
            .eq('hostaway_reservation_id', hostawayReservationId);
        }
      }

      // --- LISTING EVENTS ---
      if (event.startsWith('listing_')) {
        const listing = data as unknown as HostawayListing;
        const hostawayListingId = String(listing.id);

        if (event === 'listing_created') {
          if (!matched) continue; // Never add a property without knowing whose it is
          // Check if user already has this property
          const { data: existingProp } = await supabase
            .from('properties')
            .select('id')
            .eq('user_id', hostfiUserId)
            .eq('hostaway_listing_id', hostawayListingId)
            .single();

          if (!existingProp) {
            // Enforces the plan allowance and bills any property above the included count.
            // If the Stripe update fails the property is kept (logged) and billed on the next reconcile.
            const mapped = mapListingToProperty(listing);
            const inserted = await insertPropertyWithBilling(supabase, hostfiUserId, mapped, { rollbackOnBillingFailure: false });
            if (inserted.status === 'limit') {
              console.warn('Skipped auto-import: property limit reached for user', hostfiUserId);
            }
          }
        } else if (event === 'listing_updated') {
          const mapped = mapListingToProperty(listing);
          await supabase
            .from('properties')
            .update({
              name: mapped.name,
              address_line1: mapped.address_line1,
              city: mapped.city,
              state: mapped.state,
              zip: mapped.zip,
              status: mapped.status,
              bedrooms: mapped.bedrooms,
              bathrooms: mapped.bathrooms,
            })
            .eq('user_id', hostfiUserId)
            .eq('hostaway_listing_id', hostawayListingId);
        }
      }
    }

    return NextResponse.json({ received: true });
  } catch (error) {
    console.error('Hostaway webhook error:', error);
    return NextResponse.json({ error: 'Server error' }, { status: 500 });
  }
}
