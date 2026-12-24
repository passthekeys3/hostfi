import { NextRequest, NextResponse } from 'next/server';
import { authenticateRequest } from '@/lib/auth';
import { createRateLimiter } from '@/lib/rate-limit';
import {
  BILLING_UPDATE_FAILED_MESSAGE,
  insertPropertyWithBilling,
  reconcileBillingBestEffort,
  setPropertyStatusWithBilling,
} from '@/lib/property-billing';
import { recordsLostWithProperty } from '@/lib/property-records';
import { getServiceClient } from '@/lib/supabase/service';

const isRateLimited = createRateLimiter('properties', 10, 60_000);

/**
 * POST /api/properties — Create a new property with server-side plan limit enforcement
 */
export async function POST(request: NextRequest) {
  try {
    const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
    if (isRateLimited(ip)) {
      return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
    }

    const auth = await authenticateRequest();

    const supabase = getServiceClient();
    if (!supabase) {
      return NextResponse.json({ error: 'Database not configured' }, { status: 500 });
    }

    const body = await request.json();
    const { name, property_type, address_line1, address_line2, city, state, zip, bedrooms, bathrooms } = body;

    if (!name || !property_type || !city || !state) {
      return NextResponse.json({ error: 'Missing required fields: name, property_type, city, state' }, { status: 400 });
    }

    // Enforces the plan allowance, inserts, then bills any property above the included
    // count (rolling the insert back if Stripe cannot be updated).
    const result = await insertPropertyWithBilling(
      supabase,
      auth.userId,
      {
        name,
        property_type,
        address_line1: address_line1 || null,
        address_line2: address_line2 || null,
        city,
        state,
        zip: zip || null,
        bedrooms: bedrooms || null,
        bathrooms: bathrooms || null,
      },
      { rollbackOnBillingFailure: true }
    );

    if (result.status === 'limit') {
      const { max, plan, billable } = result.allowance;
      return NextResponse.json(
        {
          error: billable
            ? `You've reached the ${max}-property maximum. Contact support@hostfi.ai to add more.`
            : `You've reached the ${max}-property limit on the ${plan} plan. Upgrade to add more.`,
        },
        { status: 403 }
      );
    }

    if (result.status === 'billing_failed') {
      return NextResponse.json({ error: BILLING_UPDATE_FAILED_MESSAGE }, { status: 502 });
    }

    if (result.status === 'error') {
      console.error('Property insert error:', result.error);
      return NextResponse.json({ error: 'Failed to create property' }, { status: 500 });
    }

    const data = result.property;

    return NextResponse.json({ success: true, property: data });
  } catch (error) {
    if (error instanceof NextResponse) return error;
    console.error('Properties API error:', error);
    return NextResponse.json({ error: 'Failed to create property' }, { status: 500 });
  }
}

/**
 * DELETE /api/properties — Delete a property that has no records
 */
export async function DELETE(request: NextRequest) {
  try {
    const auth = await authenticateRequest();

    const { searchParams } = new URL(request.url);
    const propertyId = searchParams.get('id');

    if (!propertyId) {
      return NextResponse.json({ error: 'Property ID required' }, { status: 400 });
    }

    const supabase = getServiceClient();
    if (!supabase) {
      return NextResponse.json({ error: 'Database not configured' }, { status: 500 });
    }

    // Verify ownership
    const { data: property } = await supabase
      .from('properties')
      .select('id')
      .eq('id', propertyId)
      .eq('user_id', auth.userId)
      .single();

    if (!property) {
      return NextResponse.json({ error: 'Property not found' }, { status: 404 });
    }

    const records = await recordsLostWithProperty(supabase, propertyId);
    if (records.length > 0) {
      return NextResponse.json(
        {
          error: `This property has ${new Intl.ListFormat('en').format(records)}, and deleting it would erase them. Set its status to Inactive instead to keep them.`,
        },
        { status: 409 }
      );
    }

    const { error } = await supabase
      .from('properties')
      .delete()
      .eq('id', propertyId)
      .eq('user_id', auth.userId);

    if (error) {
      console.error('Property delete error:', error);
      return NextResponse.json({ error: 'Failed to delete property' }, { status: 500 });
    }

    // Drop the extra-property charge if this delete brought the account back under its included count.
    await reconcileBillingBestEffort(supabase, auth.userId);

    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof NextResponse) return error;
    console.error('Properties API error:', error);
    return NextResponse.json({ error: 'Failed to delete property' }, { status: 500 });
  }
}

/**
 * PATCH /api/properties — Update a property
 */
export async function PATCH(request: NextRequest) {
  try {
    const auth = await authenticateRequest();

    const body = await request.json();
    const { id, ...updates } = body;

    if (!id) {
      return NextResponse.json({ error: 'Property ID required' }, { status: 400 });
    }

    const supabase = getServiceClient();
    if (!supabase) {
      return NextResponse.json({ error: 'Database not configured' }, { status: 500 });
    }

    if ('status' in updates && updates.status !== 'active' && updates.status !== 'inactive') {
      return NextResponse.json({ error: 'Status must be active or inactive' }, { status: 400 });
    }

    // Only allow specific fields to be updated. Status is handled separately below because
    // it changes billing: inactive properties are not charged as extras.
    const allowedFields = ['name', 'property_type', 'address_line1', 'address_line2', 'city', 'state', 'zip', 'bedrooms', 'bathrooms', 'sqft'];
    const sanitizedUpdates: Record<string, unknown> = {};
    for (const key of allowedFields) {
      if (key in updates) {
        sanitizedUpdates[key] = updates[key];
      }
    }

    if (Object.keys(sanitizedUpdates).length > 0) {
      const { data: updated, error } = await supabase
        .from('properties')
        .update(sanitizedUpdates)
        .eq('id', id)
        .eq('user_id', auth.userId)
        .select('id')
        .maybeSingle();

      if (error) {
        console.error('Property update error:', error);
        return NextResponse.json({ error: 'Failed to update property' }, { status: 500 });
      }
      if (!updated) {
        return NextResponse.json({ error: 'Property not found' }, { status: 404 });
      }
    }

    if ('status' in updates) {
      const change = await setPropertyStatusWithBilling(supabase, auth.userId, id, updates.status);
      if (change.status === 'not_found') {
        return NextResponse.json({ error: 'Property not found' }, { status: 404 });
      }
      if (change.status === 'billing_failed') {
        return NextResponse.json(
          { error: "We couldn't update your billing to reactivate this property, so it is still inactive. Try again." },
          { status: 502 }
        );
      }
      if (change.status === 'error') {
        console.error('Property status update error:', change.error);
        return NextResponse.json({ error: 'Failed to update property' }, { status: 500 });
      }
    }

    const { data, error: readError } = await supabase
      .from('properties')
      .select()
      .eq('id', id)
      .eq('user_id', auth.userId)
      .maybeSingle();

    if (readError || !data) {
      if (readError) console.error('Property read-back error:', readError);
      return NextResponse.json({ error: readError ? 'Failed to update property' : 'Property not found' }, { status: readError ? 500 : 404 });
    }

    return NextResponse.json({ success: true, property: data });
  } catch (error) {
    if (error instanceof NextResponse) return error;
    console.error('Properties API error:', error);
    return NextResponse.json({ error: 'Failed to update property' }, { status: 500 });
  }
}
