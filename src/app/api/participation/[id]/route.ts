import { NextRequest, NextResponse } from 'next/server';
import { authenticateRequest } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import type { ParticipationInput } from '@/lib/str-loophole';
import { requireTaxPlan, validateForUser } from '@/lib/participation-api';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EDITABLE = ['property_id', 'work_date', 'person', 'worker_name', 'hours', 'category', 'description'] as const;

/** PATCH /api/participation/[id] — update an entry. The merged result is validated as a whole. */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Entry not found' }, { status: 404 });

    const auth = await authenticateRequest();
    const supabase = await createClient();
    if (!supabase) return NextResponse.json({ error: 'Database not configured' }, { status: 503 });

    const blocked = await requireTaxPlan(supabase, auth.userId);
    if (blocked) return blocked;

    let body: Record<string, unknown>;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
    }
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Invalid body' }, { status: 400 });
    }

    const { data: existing } = await supabase
      .from('participation_hours')
      .select('*')
      .eq('id', id)
      .eq('user_id', auth.userId)
      .maybeSingle();
    if (!existing) return NextResponse.json({ error: 'Entry not found' }, { status: 404 });

    const merged: Record<string, unknown> = {};
    for (const key of EDITABLE) merged[key] = key in body ? body[key] : existing[key];

    // Switching away from "someone else" drops the stored worker name.
    if ('person' in body && body.person !== 'other' && !('worker_name' in body)) merged.worker_name = null;

    const checked = await validateForUser(supabase, auth.userId, merged as ParticipationInput, existing.property_id);
    if ('response' in checked) return checked.response;

    const { data, error } = await supabase
      .from('participation_hours')
      .update(checked.value)
      .eq('id', id)
      .eq('user_id', auth.userId)
      .select('*')
      .single();
    if (error) {
      console.error('Participation update error:', error);
      return NextResponse.json({ error: 'Failed to update entry' }, { status: 500 });
    }
    return NextResponse.json({ success: true, entry: data });
  } catch (error) {
    if (error instanceof NextResponse) return error;
    console.error('Participation API error:', error);
    return NextResponse.json({ error: 'Failed to update entry' }, { status: 500 });
  }
}

/** DELETE /api/participation/[id] */
export async function DELETE(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Entry not found' }, { status: 404 });

    const auth = await authenticateRequest();
    const supabase = await createClient();
    if (!supabase) return NextResponse.json({ error: 'Database not configured' }, { status: 503 });

    const blocked = await requireTaxPlan(supabase, auth.userId);
    if (blocked) return blocked;

    const { data, error } = await supabase
      .from('participation_hours')
      .delete()
      .eq('id', id)
      .eq('user_id', auth.userId)
      .select('id');
    if (error) {
      console.error('Participation delete error:', error);
      return NextResponse.json({ error: 'Failed to delete entry' }, { status: 500 });
    }
    if (!data || data.length === 0) return NextResponse.json({ error: 'Entry not found' }, { status: 404 });
    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof NextResponse) return error;
    console.error('Participation API error:', error);
    return NextResponse.json({ error: 'Failed to delete entry' }, { status: 500 });
  }
}
