import { NextRequest, NextResponse } from 'next/server';
import { getServiceClient } from '@/lib/integrations/pms-route-helpers';
import { isCancelledStatus } from '@/lib/integrations/booking-sync';
import { resolveWebhookTargets } from '@/lib/integrations/webhook-targets';
import crypto from 'crypto';
import {
  mapPropertyToHostFi,
  mapBookingToRevenue,
  type OwnerRezProperty,
  type OwnerRezBooking,
} from '@/lib/integrations/ownerrez';
import { insertPropertyWithBilling, reconcileBillingBestEffort } from '@/lib/property-billing';

function verifyAuth(request: NextRequest): boolean {
  const expectedUser = process.env.OWNERREZ_WEBHOOK_USER;
  const expectedPass = process.env.OWNERREZ_WEBHOOK_PASSWORD;
  if (!expectedUser || !expectedPass) return false;

  const authHeader = request.headers.get('authorization');
  const expected = 'Basic ' + Buffer.from(`${expectedUser}:${expectedPass}`).toString('base64');
  // Use constant-time comparison to prevent timing attacks
  if (!authHeader || authHeader.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(authHeader), Buffer.from(expected));
}

/**
 * OwnerRez Webhook Handler
 * POST /api/integrations/ownerrez/webhook
 * 
 * Payload format:
 * {
 *   id: guid,
 *   user_id: number,
 *   action: "entity_create" | "entity_update" | "entity_delete" | "application_authorization_revoked" | "webhook_test",
 *   entity_type: "booking" | "property" | "guest" | "inquiry" | "quote" | ...,
 *   entity_id: number,
 *   categories: string[],
 *   entity: { ...full entity object... }
 * }
 */
export async function POST(request: NextRequest) {
  try {
    if (!verifyAuth(request)) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await request.json();
    const supabase = getServiceClient();
    if (!supabase) {
      return NextResponse.json({ error: 'Not configured' }, { status: 500 });
    }

    const { action, entity_type, entity_id, entity, user_id } = body as {
      action: string;
      entity_type?: string;
      entity_id?: number;
      entity?: Record<string, unknown>;
      user_id: number;
      categories?: string[];
    };

    console.info(`OwnerRez webhook: action=${action} entity_type=${entity_type} entity_id=${entity_id} user_id=${user_id}`);

    // Find the HostFi user by OwnerRez user_id stored in metadata
    // First try exact match via ownerrez_user_id in metadata
    const { data: connections } = await supabase
      .from('integration_connections')
      .select('user_id, credentials, metadata')
      .eq('provider', 'ownerrez')
      .eq('active', true);

    if (!connections || connections.length === 0) {
      return NextResponse.json({ received: true, note: 'No active connections' });
    }

    // Match the event's OwnerRez account. Unmatched events only reach connections with no
    // account id on file, and only for bookings and properties those hosts already track.
    const { connections: targetConnections, matched } = resolveWebhookTargets(
      connections, user_id, c => c.metadata?.ownerrez_user_id
    );

    // ========================================================================
    // App revocation
    // ========================================================================
    if (action === 'application_authorization_revoked') {
      if (!matched) {
        console.warn('OwnerRez webhook: revocation for an account with no matching connection, ignored');
        return NextResponse.json({ received: true, note: 'No matching connection' });
      }
      for (const conn of targetConnections) {
        await supabase.from('integration_connections')
          .update({ status: 'disconnected', credentials: null, active: false })
          .eq('user_id', conn.user_id)
          .eq('provider', 'ownerrez');
      }
      return NextResponse.json({ received: true });
    }

    // ========================================================================
    // Test webhook
    // ========================================================================
    if (action === 'webhook_test') {
      return NextResponse.json({ received: true, test: true });
    }

    // ========================================================================
    // Entity events — process for each connected user
    // ========================================================================
    for (const conn of targetConnections) {
      const hostfiUserId = conn.user_id;

      // --- BOOKING EVENTS ---
      if (entity_type === 'booking' && entity && entity_id) {
        const booking = entity as unknown as OwnerRezBooking;
        const orBookingId = String(entity_id);

        if (booking.is_block) continue; // Dates the owner blocked off, not a stay

        if ((action === 'entity_create' || action === 'entity_update') && !isCancelledStatus(booking.status)) {
          // Find matching HostFi property
          const { data: prop } = await supabase
            .from('properties')
            .select('id')
            .eq('user_id', hostfiUserId)
            .eq('ownerrez_property_id', String(booking.property_id))
            .single();

          if (!prop) continue; // Property not tracked in HostFi

          // Check if revenue entry already exists
          const { data: existing } = await supabase
            .from('revenue')
            .select('id')
            .eq('user_id', hostfiUserId)
            .eq('ownerrez_booking_id', orBookingId)
            .single();

          const mapped = mapBookingToRevenue(booking, prop.id);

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
                description: mapped.description,
              })
              .eq('id', existing.id);
          } else {
            // Create new revenue entry
            const { error } = await supabase
              .from('revenue')
              .insert({ user_id: hostfiUserId, ...mapped });
            if (error) {
              console.error(`OwnerRez webhook: failed to create booking ${orBookingId}:`, error.message);
            }
          }
        } else if (action === 'entity_delete' || isCancelledStatus(booking.status)) {
          // Remove the revenue entry
          await supabase
            .from('revenue')
            .delete()
            .eq('user_id', hostfiUserId)
            .eq('ownerrez_booking_id', orBookingId);
        }
      }

      // --- PROPERTY EVENTS ---
      if (entity_type === 'property' && entity && entity_id) {
        const property = entity as unknown as OwnerRezProperty;
        const orPropertyId = String(entity_id);

        if (action === 'entity_create') {
          if (!matched) continue; // Never add a property without knowing whose it is
          // Check if user already has this property
          const { data: existingProp } = await supabase
            .from('properties')
            .select('id')
            .eq('user_id', hostfiUserId)
            .eq('ownerrez_property_id', orPropertyId)
            .single();

          if (!existingProp) {
            // Enforces the plan allowance and bills any property above the included count.
            // If the Stripe update fails the property is kept (logged) and billed on the next reconcile.
            const mapped = mapPropertyToHostFi(property);
            const inserted = await insertPropertyWithBilling(supabase, hostfiUserId, mapped, { rollbackOnBillingFailure: false });
            if (inserted.status === 'limit') {
              console.warn('Skipped auto-import: property limit reached for user', hostfiUserId);
            }
          }
        } else if (action === 'entity_update') {
          const mapped = mapPropertyToHostFi(property);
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
            .eq('user_id', hostfiUserId)
            .eq('ownerrez_property_id', orPropertyId);
          // The update can switch the property between active and inactive; only active ones are billed.
          await reconcileBillingBestEffort(supabase, hostfiUserId);
        } else if (action === 'entity_delete') {
          // Don't auto-delete properties — just mark inactive
          await supabase
            .from('properties')
            .update({ status: 'inactive' })
            .eq('user_id', hostfiUserId)
            .eq('ownerrez_property_id', orPropertyId);
          // Inactive properties are not billed, so the extra-property charge may drop.
          await reconcileBillingBestEffort(supabase, hostfiUserId);
        }
      }
    }

    return NextResponse.json({ received: true });
  } catch (error) {
    console.error('OwnerRez webhook error:', error);
    return NextResponse.json({ error: 'Server error' }, { status: 500 });
  }
}
