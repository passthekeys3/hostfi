import { NextRequest, NextResponse } from 'next/server';
import { authenticateRequest } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import type { AssetInput } from '@/lib/depreciation';
import { requireTaxPlan, validateForUser } from '@/lib/depreciation-api';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EDITABLE = [
  'property_id', 'expense_id', 'name', 'asset_class', 'cost_basis', 'land_value',
  'placed_in_service', 'recovery_years', 'bonus', 'disposed_on', 'notes',
] as const;

/** PATCH /api/depreciation/[id] — update an asset. The merged result is validated as a whole. */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Asset not found' }, { status: 404 });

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
      .from('depreciation_assets')
      .select('*')
      .eq('id', id)
      .eq('user_id', auth.userId)
      .maybeSingle();
    if (!existing) return NextResponse.json({ error: 'Asset not found' }, { status: 404 });

    const merged: Record<string, unknown> = {};
    for (const key of EDITABLE) merged[key] = key in body ? body[key] : existing[key];

    const checked = await validateForUser(supabase, auth.userId, merged as AssetInput, existing.property_id);
    if ('response' in checked) return checked.response;

    const { data, error } = await supabase
      .from('depreciation_assets')
      .update(checked.value)
      .eq('id', id)
      .eq('user_id', auth.userId)
      .select('*')
      .single();
    if (error) {
      if (error.code === '23505') {
        return NextResponse.json({ error: 'That expense is already linked to an asset.' }, { status: 409 });
      }
      console.error('Depreciation update error:', error);
      return NextResponse.json({ error: 'Failed to update asset' }, { status: 500 });
    }
    return NextResponse.json({ success: true, asset: data });
  } catch (error) {
    if (error instanceof NextResponse) return error;
    console.error('Depreciation API error:', error);
    return NextResponse.json({ error: 'Failed to update asset' }, { status: 500 });
  }
}

/** DELETE /api/depreciation/[id] */
export async function DELETE(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Asset not found' }, { status: 404 });

    const auth = await authenticateRequest();
    const supabase = await createClient();
    if (!supabase) return NextResponse.json({ error: 'Database not configured' }, { status: 503 });

    const blocked = await requireTaxPlan(supabase, auth.userId);
    if (blocked) return blocked;

    const { data, error } = await supabase
      .from('depreciation_assets')
      .delete()
      .eq('id', id)
      .eq('user_id', auth.userId)
      .select('id');
    if (error) {
      console.error('Depreciation delete error:', error);
      return NextResponse.json({ error: 'Failed to delete asset' }, { status: 500 });
    }
    if (!data || data.length === 0) return NextResponse.json({ error: 'Asset not found' }, { status: 404 });
    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof NextResponse) return error;
    console.error('Depreciation API error:', error);
    return NextResponse.json({ error: 'Failed to delete asset' }, { status: 500 });
  }
}
