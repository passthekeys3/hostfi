/**
 * POST /api/integrations/hospitable-connect/webhook - Webhook handler
 *
 * Handles Hospitable Connect webhook events:
 * - property.created / property.updated / property.deleted
 * - reservation.created / reservation.updated / reservation.cancelled
 * - connection.activated / connection.deactivated
 *
 * Property and reservation payloads are mapped with the same functions as the
 * Hospitable Connect sync, and rows are matched on the same columns
 * (hospitable_connect_listing_id, hospitable_connect_reservation_id), so a
 * webhook update and a manual sync never create duplicates of each other.
 *
 * Verifies HMAC signature using HOSPITABLE_CONNECT_WEBHOOK_SECRET.
 */

import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { type SupabaseClient } from '@supabase/supabase-js';
import { getServiceClient } from '@/lib/integrations/pms-route-helpers';
import { insertPropertyWithBilling, reconcileBillingBestEffort } from '@/lib/property-billing';
import {
  extractExpenses,
  mapListingToProperty,
  mapReservationToRevenue,
  type HospitableConnectListing,
  type HospitableConnectReservation,
} from '@/lib/integrations/hospitable-connect';
import { removeBookingTaxExpense } from '@/lib/integrations/booking-taxes';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Supabase = SupabaseClient<any>;

/**
 * Verify HMAC-SHA256 signature from Hospitable Connect
 */
function verifySignature(rawBody: string, signatureHeader: string | null): boolean {
  const secret = process.env.HOSPITABLE_CONNECT_WEBHOOK_SECRET;
  if (!secret) {
    // In production, reject unsigned webhooks
    return process.env.NODE_ENV !== 'production';
  }
  if (!signatureHeader) return false;

  const expected = crypto
    .createHmac('sha256', secret)
    .update(rawBody)
    .digest('hex');

  // Support both raw hex and "sha256=hex" formats
  const provided = signatureHeader.startsWith('sha256=')
    ? signatureHeader.slice(7)
    : signatureHeader;

  if (provided.length !== expected.length) return false;

  return crypto.timingSafeEqual(
    Buffer.from(provided),
    Buffer.from(expected)
  );
}

export async function POST(request: NextRequest) {
  try {
    const rawBody = await request.text();

    // Verify webhook signature
    const signature = request.headers.get('x-hospitable-signature')
      || request.headers.get('x-webhook-signature')
      || request.headers.get('x-signature');

    if (!verifySignature(rawBody, signature)) {
      return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
    }

    const body = JSON.parse(rawBody);
    const eventType: string = body.event || body.type || body.action || 'unknown';
    const data = body.data || body.payload || body;

    console.info('Hospitable Connect webhook:', JSON.stringify({
      event: eventType,
      customerId: body.customer_id || data.customer_id,
      timestamp: new Date().toISOString(),
    }));

    const supabase = getServiceClient();
    if (!supabase) {
      console.error('Hospitable Connect webhook: Supabase not configured');
      return NextResponse.json({ received: true });
    }

    // Route by event type
    if (eventType.startsWith('property.') || eventType.startsWith('listing.')) {
      await handlePropertyEvent(supabase, eventType, data, body);
    } else if (eventType.startsWith('reservation.') || eventType.startsWith('booking.')) {
      await handleReservationEvent(supabase, eventType, data, body);
    } else if (eventType.startsWith('connection.') || eventType.startsWith('channel.')) {
      await handleConnectionEvent(supabase, eventType, data, body);
    } else {
      // Log unhandled event types for future implementation
      console.info('Hospitable Connect webhook: unhandled event type:', eventType);
    }

    return NextResponse.json({ received: true });
  } catch (error) {
    console.error('Hospitable Connect webhook error:', error);
    // Always return 200 to prevent retries
    return NextResponse.json({ received: true });
  }
}

/** The HostFi user connected to a Hospitable Connect customer, or null. */
async function findConnectedUser(
  supabase: Supabase,
  data: Record<string, unknown>,
  body: Record<string, unknown>
): Promise<string | null> {
  const customerId = data.customer_id || body.customer_id || data.user_id;
  if (!customerId) return null;

  const { data: connection } = await supabase
    .from('integration_connections')
    .select('user_id')
    .eq('provider', 'hospitable_connect')
    .eq('active', true)
    .filter('metadata->>hospitable_connect_customer_id', 'eq', String(customerId))
    .single();

  if (!connection) {
    console.warn('No Hospitable Connect connection for customer:', customerId);
    return null;
  }
  return connection.user_id as string;
}

function isRemoval(eventType: string): boolean {
  return /deleted|removed|cancel/.test(eventType);
}

function hasText(value: unknown): boolean {
  return typeof value === 'string' && value.trim() !== '';
}

/**
 * Property fields to refresh from a webhook payload: the mapped value of each field the
 * payload actually has. Missing fields are left alone rather than set to the mapper's
 * placeholders ("Unnamed Property", "Address pending", ...).
 */
function listingUpdateFields(
  data: Record<string, unknown>,
  mapped: ReturnType<typeof mapListingToProperty>
): Record<string, unknown> {
  const update: Record<string, unknown> = { status: mapped.status };
  if (hasText(data.public_name) || hasText(data.private_name)) update.name = mapped.name;
  const addr = (data.address && typeof data.address === 'object' ? data.address : {}) as Record<string, unknown>;
  if (hasText(addr.street)) update.address_line1 = mapped.address_line1;
  if (hasText(addr.city)) update.city = mapped.city;
  if (hasText(addr.state)) update.state = mapped.state;
  if (['zipcode', 'zip', 'zip_code', 'postal_code', 'postcode'].some(k => hasText(addr[k]))) update.zip = mapped.zip;
  return update;
}

/**
 * Handle property events: create, refresh or deactivate the matching property.
 */
async function handlePropertyEvent(
  supabase: Supabase,
  eventType: string,
  data: Record<string, unknown>,
  body: Record<string, unknown>
) {
  const listingId = data.id || data.listing_id || data.property_id;
  if (!listingId) {
    console.warn('Hospitable Connect property event missing a listing id:', { eventType });
    return;
  }

  const userId = await findConnectedUser(supabase, data, body);
  if (!userId) return;

  if (isRemoval(eventType)) {
    // Keep the property and its history; mark it inactive.
    const { error } = await supabase
      .from('properties')
      .update({ status: 'inactive' })
      .eq('user_id', userId)
      .eq('hospitable_connect_listing_id', String(listingId));
    if (error) console.error('Hospitable Connect webhook: property deactivate failed:', error.message);
    // Inactive properties are not billed, so the extra-property charge may drop.
    else await reconcileBillingBestEffort(supabase, userId);
    return;
  }

  const mapped = mapListingToProperty({ ...data, id: String(listingId) } as unknown as HospitableConnectListing);

  const { data: existing } = await supabase
    .from('properties')
    .select('id, status')
    .eq('user_id', userId)
    .eq('hospitable_connect_listing_id', String(listingId))
    .maybeSingle();

  if (existing) {
    // Known property: refresh the fields the sync refreshes (no allowance change), but only
    // those the payload carries, so a partial event never writes placeholders.
    const update = listingUpdateFields(data, mapped);
    const { error } = await supabase.from('properties').update(update).eq('id', existing.id);
    if (error) console.error('Hospitable Connect webhook: property update failed:', error.message);
    // A live listing makes an inactive property active again, and active properties are billed.
    else if (existing.status === 'inactive' && update.status === 'active') {
      await reconcileBillingBestEffort(supabase, userId);
    }
    return;
  }

  // New property: enforce the plan allowance and bill for it when it is above the included count.
  // The property is kept if Stripe fails (rollbackOnBillingFailure: false); a later reconcile bills it.
  const result = await insertPropertyWithBilling(supabase, userId, mapped, {
    rollbackOnBillingFailure: false,
  });
  if (result.status === 'limit') {
    console.warn('Hospitable Connect webhook: property skipped, plan property limit reached:', {
      userId,
      listingId: String(listingId),
      max: result.allowance.max,
    });
  } else if (result.status === 'error') {
    console.error('Hospitable Connect webhook: property insert failed:', result.error);
  }
}

/**
 * Handle reservation events: add or refresh the booking's revenue, or remove it when cancelled.
 */
async function handleReservationEvent(
  supabase: Supabase,
  eventType: string,
  data: Record<string, unknown>,
  body: Record<string, unknown>
) {
  const reservation = data as unknown as HospitableConnectReservation;
  const reservationId = data.id || data.reservation_id;
  if (!reservationId) {
    console.warn('Hospitable Connect reservation event missing a reservation id:', { eventType });
    return;
  }

  const userId = await findConnectedUser(supabase, data, body);
  if (!userId) return;

  const status = typeof reservation.status === 'string' ? reservation.status : '';
  if (isRemoval(eventType) || /cancel|declined|denied/i.test(status)) {
    // Same as the Hostaway webhook: a cancelled booking's revenue entry is removed.
    const { data: removed, error } = await supabase
      .from('revenue')
      .delete()
      .eq('user_id', userId)
      .eq('hospitable_connect_reservation_id', String(reservationId))
      .select('confirmation_code');
    if (error) {
      console.error('Hospitable Connect webhook: revenue delete failed:', error.message);
      return;
    }
    await removeBookingTaxExpense(
      supabase, userId, removed?.[0]?.confirmation_code || reservation.platform_id || String(reservationId)
    );
    return;
  }

  const listingId = reservation.listing_id || reservation.listing?.id || data.property_id;
  if (!listingId) {
    console.warn('Hospitable Connect reservation event missing a listing id:', { eventType });
    return;
  }

  const { data: property } = await supabase
    .from('properties')
    .select('id')
    .eq('user_id', userId)
    .eq('hospitable_connect_listing_id', String(listingId))
    .maybeSingle();
  if (!property) return; // Listing not imported into HostFi

  const hasPayout = typeof reservation.financials?.host?.payout?.amount === 'number';
  const hasDates = hasText(reservation.arrival_date);
  const mapped = mapReservationToRevenue(
    { ...reservation, id: String(reservationId), platform: hasText(reservation.platform) ? reservation.platform : '' },
    property.id as string
  );

  const { data: existing } = await supabase
    .from('revenue')
    .select('id')
    .eq('user_id', userId)
    .eq('hospitable_connect_reservation_id', String(reservationId))
    .maybeSingle();

  if (existing) {
    // Refresh only what the payload carries, so a partial event never zeroes an amount or a date.
    const update: Record<string, unknown> = {};
    if (hasPayout) {
      update.amount = mapped.amount;
      update.platform_fee = mapped.platform_fee;
      update.payout_amount = mapped.payout_amount;
    }
    if (hasDates) {
      update.check_in = mapped.check_in;
      update.check_out = mapped.check_out;
      update.date = mapped.date;
      update.nights = mapped.nights;
    }
    if (hasText(reservation.platform)) update.platform = mapped.platform;
    if (reservation.guest) update.guest_name = mapped.guest_name;
    if (hasText(reservation.platform_id)) update.confirmation_code = mapped.confirmation_code;
    if (Object.keys(update).length === 0) return;
    const { error } = await supabase.from('revenue').update(update).eq('id', existing.id);
    if (error) console.error('Hospitable Connect webhook: revenue update failed:', error.message);
    return;
  }

  if (!hasPayout || !hasDates) {
    // Not enough to record the booking; the next sync imports it from the API.
    console.warn('Hospitable Connect webhook: reservation payload has no payout or dates; left for the next sync:', {
      reservationId: String(reservationId),
    });
    return;
  }

  const { error } = await supabase.from('revenue').insert({ user_id: userId, ...mapped });
  if (error) {
    console.error('Hospitable Connect webhook: revenue insert failed:', error.message);
    return;
  }

  // Same as the sync: a newly imported booking brings its host-side taxes as expenses.
  for (const expense of extractExpenses(reservation, property.id as string)) {
    const { error: expenseError } = await supabase.from('expenses').insert({ user_id: userId, ...expense });
    if (expenseError) console.warn('Hospitable Connect webhook: expense insert failed:', expenseError.message);
  }
}

/**
 * Handle connection status events
 */
async function handleConnectionEvent(
  supabase: Supabase,
  eventType: string,
  data: Record<string, unknown>,
  body: Record<string, unknown>
) {
  const customerId = data.customer_id || body.customer_id;
  if (!customerId) {
    console.warn('Hospitable Connect connection event missing customer_id');
    return;
  }

  const isDeactivated = eventType.includes('deactivated') || eventType.includes('disconnected');

  await supabase
    .from('integration_connections')
    .update({
      active: !isDeactivated,
      status: isDeactivated ? 'disconnected' : 'connected',
    })
    .eq('provider', 'hospitable_connect')
    .filter('metadata->>hospitable_connect_customer_id', 'eq', String(customerId));

  console.info(`Hospitable Connect: customer ${customerId} ${isDeactivated ? 'disconnected' : 'connected'}`);
}

// Also handle GET for webhook verification if needed
export async function GET() {
  return NextResponse.json({ status: 'ok', integration: 'hospitable_connect' });
}
