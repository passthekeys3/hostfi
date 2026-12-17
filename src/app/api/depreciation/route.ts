import { NextRequest, NextResponse } from 'next/server';
import { authenticateRequest } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import type { AssetInput } from '@/lib/depreciation';
import { loadConventionRows, requireTaxPlan, validateForUser } from '@/lib/depreciation-api';

/** GET /api/depreciation — all of the user's depreciation assets and per-year convention elections. */
export async function GET() {
  try {
    const auth = await authenticateRequest();
    const supabase = await createClient();
    if (!supabase) return NextResponse.json({ error: 'Database not configured' }, { status: 503 });

    const blocked = await requireTaxPlan(supabase, auth.userId);
    if (blocked) return blocked;

    const { data, error } = await supabase
      .from('depreciation_assets')
      .select('*')
      .eq('user_id', auth.userId)
      .order('placed_in_service', { ascending: true });
    if (error) {
      console.error('Depreciation list error:', error);
      return NextResponse.json({ error: 'Failed to load depreciation assets' }, { status: 500 });
    }
    const conventions = await loadConventionRows(supabase, auth.userId);
    return NextResponse.json({ assets: data ?? [], conventions });
  } catch (error) {
    if (error instanceof NextResponse) return error;
    console.error('Depreciation API error:', error);
    return NextResponse.json({ error: 'Failed to load depreciation assets' }, { status: 500 });
  }
}

/** POST /api/depreciation — create an asset. */
export async function POST(request: NextRequest) {
  try {
    const auth = await authenticateRequest();
    const supabase = await createClient();
    if (!supabase) return NextResponse.json({ error: 'Database not configured' }, { status: 503 });

    const blocked = await requireTaxPlan(supabase, auth.userId);
    if (blocked) return blocked;

    let body: AssetInput;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
    }
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Invalid body' }, { status: 400 });
    }

    const checked = await validateForUser(supabase, auth.userId, body);
    if ('response' in checked) return checked.response;

    const { data, error } = await supabase
      .from('depreciation_assets')
      .insert({ ...checked.value, user_id: auth.userId })
      .select('*')
      .single();
    if (error) {
      if (error.code === '23505') {
        return NextResponse.json({ error: 'That expense is already linked to an asset.' }, { status: 409 });
      }
      console.error('Depreciation insert error:', error);
      return NextResponse.json({ error: 'Failed to create asset' }, { status: 500 });
    }
    return NextResponse.json({ success: true, asset: data }, { status: 201 });
  } catch (error) {
    if (error instanceof NextResponse) return error;
    console.error('Depreciation API error:', error);
    return NextResponse.json({ error: 'Failed to create asset' }, { status: 500 });
  }
}
