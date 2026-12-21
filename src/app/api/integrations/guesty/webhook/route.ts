import { NextRequest, NextResponse } from 'next/server';
import { getServiceClient } from '@/lib/integrations/pms-route-helpers';
import { isCancelledStatus } from '@/lib/integrations/booking-sync';
import { resolveWebhookTargets } from '@/lib/integrations/webhook-targets';
import { createHmac } from 'crypto';
import {
  mapListingToProperty,
  mapReservationToRevenue,
  GUESTY_CONFIRMED,
  type GuestyListing,
  type GuestyReservation,
} from '@/lib/integrations/guesty';
import { insertPropertyWithBilling } from '@/lib/property-billing';

/**
 * Verify webhook authenticity using Guesty's webhook secret (HMAC SHA256)
 * Guesty sends signature in X-Guesty-Signature header
 */
function verifyWebhook(rawBody: string, signature: string | null): boolean {
  const secret = process.env.GUESTY_WEBHOOK_SECRET;
  if (!secret) {
    console.error('Guesty webhook: GUESTY_WEBHOOK_SECRET not set');
    return false;
  }
  if (!signature) {
    console.error('Guesty webhook: missing X-Guesty-Signature header');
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
 * Guesty Webhook Handler
 * POST /api/integrations/guesty/webhook
 * 
 * Guesty webhook payload format:
 * {
 *   event: "reservation.new" | "reservation.updated" | "reservation.cancelled" | "listing.created" | "listing.updated",
 *   data: { ...entity object... },
 *   accountId: string,
 *   timestamp: string
 * }
 */
export async function POST(request: NextRequest) {
  try {
    const rawBody = await request.text();
    const signature = request.headers.get('x-guesty-signature');

    if (!verifyWebhook(rawBody, signature)) {
      console.error('Guesty webhook: invalid signature');
      return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
    }

    const body = JSON.parse(rawBody);
    const supabase = getServiceClient();
    if (!supabase) {
      return NextResponse.json({ error: 'Not configured' }, { status: 500 });
    }

    const { event, data, accountId, timestamp } = body as {
      event: string;
      data: Record<string, unknown>;
      accountId?: string;
      timestamp?: string;
    };

    // Reject stale webhooks (older than 5 minutes) to prevent replay attacks
    if (timestamp) {
      const webhookTime = new Date(timestamp).getTime();
      if (Number.isFinite(webhookTime) && Math.abs(Date.now() - webhookTime) > 5 * 60 * 1000) {
        console.warn('Guesty webhook: stale timestamp, possible replay attack');
        return NextResponse.json({ error: 'Stale webhook' }, { status: 401 });
      }
    }

    console.info(`Guesty webhook: event=${event} accountId=${accountId}`);

    // Find the HostFi user(s) with this Guesty account connected
    const { data: connections } = await supabase
      .from('integration_connections')
      .select('user_id, credentials, metadata')
      .eq('provider', 'guesty')
      .eq('active', true);

    if (!connections || connections.length === 0) {
      return NextResponse.json({ received: true, note: 'No active connections' });
    }

    // Match the event's account. Unmatched events only reach connections with no account id
    // on file, and only for reservations and listings those hosts already track.
    const { connections: targetConnections, matched } = resolveWebhookTargets(
      connections, accountId, c => c.metadata?.account_id
    );

    // Process for each connected user
    for (const conn of targetConnections) {
      const hostfiUserId = conn.user_id;

      // --- RESERVATION EVENTS ---
      if (event.startsWith('reservation.')) {
        const reservation = data as unknown as GuestyReservation;
        const guestyReservationId = reservation._id;

        if ((event === 'reservation.new' || event === 'reservation.updated') && !isCancelledStatus(reservation.status)) {
          // Find matching HostFi property by guesty_listing_id
          const { data: prop } = await supabase
            .from('properties')
            .select('id')
            .eq('user_id', hostfiUserId)
            .eq('guesty_listing_id', reservation.listingId)
            .single();

          if (!prop) continue; // Property not tracked in HostFi

          // Check if revenue entry already exists
          const { data: existing } = await supabase
            .from('revenue')
            .select('id')
            .eq('user_id', hostfiUserId)
            .eq('guesty_reservation_id', guestyReservationId)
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
          } else if (GUESTY_CONFIRMED.includes(reservation.status)) {
            // Create new revenue entry (an inquiry or request isn't income yet)
            const { error } = await supabase
              .from('revenue')
              .insert({ user_id: hostfiUserId, ...mapped });
            if (error) {
              console.error(`Guesty webhook: failed to create reservation ${guestyReservationId}:`, error.message);
            }
          }
        } else if (event === 'reservation.cancelled' || isCancelledStatus(reservation.status)) {
          // Remove the revenue entry
          await supabase
            .from('revenue')
            .delete()
            .eq('user_id', hostfiUserId)
            .eq('guesty_reservation_id', guestyReservationId);
        }
      }

      // --- LISTING EVENTS ---
      if (event.startsWith('listing.')) {
        const listing = data as unknown as GuestyListing;
        const guestyListingId = listing._id;

        if (event === 'listing.created') {
          if (!matched) continue; // Never add a property without knowing whose it is
          // Check if user already has this property
          const { data: existingProp } = await supabase
            .from('properties')
            .select('id')
            .eq('user_id', hostfiUserId)
            .eq('guesty_listing_id', guestyListingId)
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
        } else if (event === 'listing.updated') {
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
            .eq('guesty_listing_id', guestyListingId);
        }
      }
    }

    return NextResponse.json({ received: true });
  } catch (error) {
    console.error('Guesty webhook error:', error);
    return NextResponse.json({ error: 'Server error' }, { status: 500 });
  }
}
