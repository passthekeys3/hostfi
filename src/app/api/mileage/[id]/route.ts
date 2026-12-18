import { NextRequest, NextResponse } from 'next/server';
import { authenticateRequest } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import type { MileageInput } from '@/lib/mileage';
import { validateForUser } from '@/lib/mileage-api';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EDITABLE = ['property_id', 'trip_date', 'purpose', 'start_location', 'end_location', 'miles', 'round_trip'] as const;

/** PATCH /api/mileage/[id] — update a trip. The merged result is validated as a whole. */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Trip not found' }, { status: 404 });

    const auth = await authenticateRequest();
    const supabase = await createClient();
    if (!supabase) return NextResponse.json({ error: 'Database not configured' }, { status: 503 });

    let body: Record<string, unknown>;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json({ error: 'Invalid body' }, { status: 400 });
    }

    const { data: existing } = await supabase
      .from('mileage_trips')
      .select('*')
      .eq('id', id)
      .eq('user_id', auth.userId)
      .maybeSingle();
    if (!existing) return NextResponse.json({ error: 'Trip not found' }, { status: 404 });

    const merged: Record<string, unknown> = {};
    for (const key of EDITABLE) merged[key] = key in body ? body[key] : existing[key];
    // The column is numeric, so it can come back as a string.
    if (!('miles' in body)) merged.miles = Number(existing.miles);

    const checked = await validateForUser(supabase, auth.userId, merged as MileageInput, existing.property_id);
    if ('response' in checked) return checked.response;

    const { data, error } = await supabase
      .from('mileage_trips')
      .update(checked.value)
      .eq('id', id)
      .eq('user_id', auth.userId)
      .select('*')
      .single();
    if (error) {
      console.error('Mileage update error:', error);
      return NextResponse.json({ error: 'Failed to update trip' }, { status: 500 });
    }
    return NextResponse.json({ success: true, trip: data });
  } catch (error) {
    if (error instanceof NextResponse) return error;
    console.error('Mileage API error:', error);
    return NextResponse.json({ error: 'Failed to update trip' }, { status: 500 });
  }
}

/** DELETE /api/mileage/[id] */
export async function DELETE(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Trip not found' }, { status: 404 });

    const auth = await authenticateRequest();
    const supabase = await createClient();
    if (!supabase) return NextResponse.json({ error: 'Database not configured' }, { status: 503 });

    const { data, error } = await supabase
      .from('mileage_trips')
      .delete()
      .eq('id', id)
      .eq('user_id', auth.userId)
      .select('id');
    if (error) {
      console.error('Mileage delete error:', error);
      return NextResponse.json({ error: 'Failed to delete trip' }, { status: 500 });
    }
    if (!data || data.length === 0) return NextResponse.json({ error: 'Trip not found' }, { status: 404 });
    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof NextResponse) return error;
    console.error('Mileage API error:', error);
    return NextResponse.json({ error: 'Failed to delete trip' }, { status: 500 });
  }
}
