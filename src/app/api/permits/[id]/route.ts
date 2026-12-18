import { NextRequest, NextResponse } from 'next/server';
import { authenticateRequest } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import type { PermitInput } from '@/lib/permits';
import { validateForUser } from '@/lib/permits-api';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EDITABLE = [
  'property_id', 'jurisdiction', 'permit_type', 'permit_number',
  'issued_on', 'expires_on', 'renewal_fee', 'renewal_url', 'notes',
] as const;

/**
 * PATCH /api/permits/[id] — update a permit. The merged result is validated as a whole.
 * Changing the expiry date (a renewal) clears the reminder history so the new date is reminded about again.
 */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Permit not found' }, { status: 404 });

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
      .from('property_permits')
      .select('*')
      .eq('id', id)
      .eq('user_id', auth.userId)
      .maybeSingle();
    if (!existing) return NextResponse.json({ error: 'Permit not found' }, { status: 404 });

    const merged: Record<string, unknown> = {};
    for (const key of EDITABLE) merged[key] = key in body ? body[key] : existing[key];

    const checked = await validateForUser(supabase, auth.userId, merged as PermitInput, existing.property_id);
    if ('response' in checked) return checked.response;

    const update: Record<string, unknown> = { ...checked.value };
    if (checked.value.expires_on !== (existing.expires_on ?? null)) update.last_reminder_days = null;

    const { data, error } = await supabase
      .from('property_permits')
      .update(update)
      .eq('id', id)
      .eq('user_id', auth.userId)
      .select('*')
      .single();
    if (error) {
      console.error('Permit update error:', error);
      return NextResponse.json({ error: 'Failed to update permit' }, { status: 500 });
    }
    return NextResponse.json({ success: true, permit: data });
  } catch (error) {
    if (error instanceof NextResponse) return error;
    console.error('Permits API error:', error);
    return NextResponse.json({ error: 'Failed to update permit' }, { status: 500 });
  }
}

/** DELETE /api/permits/[id] */
export async function DELETE(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Permit not found' }, { status: 404 });

    const auth = await authenticateRequest();
    const supabase = await createClient();
    if (!supabase) return NextResponse.json({ error: 'Database not configured' }, { status: 503 });

    const { data, error } = await supabase
      .from('property_permits')
      .delete()
      .eq('id', id)
      .eq('user_id', auth.userId)
      .select('id');
    if (error) {
      console.error('Permit delete error:', error);
      return NextResponse.json({ error: 'Failed to delete permit' }, { status: 500 });
    }
    if (!data || data.length === 0) return NextResponse.json({ error: 'Permit not found' }, { status: 404 });
    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof NextResponse) return error;
    console.error('Permits API error:', error);
    return NextResponse.json({ error: 'Failed to delete permit' }, { status: 500 });
  }
}
