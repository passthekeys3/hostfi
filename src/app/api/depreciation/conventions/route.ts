import { NextRequest, NextResponse } from 'next/server';
import { authenticateRequest } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import { requireTaxPlan, validateConventionInput, type ConventionInput } from '@/lib/depreciation-api';

/** GET /api/depreciation/conventions — the user's per-year convention elections. */
export async function GET() {
  try {
    const auth = await authenticateRequest();
    const supabase = await createClient();
    if (!supabase) return NextResponse.json({ error: 'Database not configured' }, { status: 503 });

    const blocked = await requireTaxPlan(supabase, auth.userId);
    if (blocked) return blocked;

    const { data, error } = await supabase
      .from('depreciation_conventions')
      .select('tax_year, convention')
      .eq('user_id', auth.userId)
      .order('tax_year', { ascending: true });
    if (error) {
      console.error('Depreciation conventions list error:', error);
      return NextResponse.json({ error: 'Failed to load conventions' }, { status: 500 });
    }
    return NextResponse.json({ conventions: data ?? [] });
  } catch (error) {
    if (error instanceof NextResponse) return error;
    console.error('Depreciation conventions API error:', error);
    return NextResponse.json({ error: 'Failed to load conventions' }, { status: 500 });
  }
}

/** PUT /api/depreciation/conventions — set the convention for one tax year { tax_year, convention }. */
export async function PUT(request: NextRequest) {
  try {
    const auth = await authenticateRequest();
    const supabase = await createClient();
    if (!supabase) return NextResponse.json({ error: 'Database not configured' }, { status: 503 });

    const blocked = await requireTaxPlan(supabase, auth.userId);
    if (blocked) return blocked;

    let body: ConventionInput;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
    }
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Invalid body' }, { status: 400 });
    }

    const checked = validateConventionInput(body);
    if (!checked.ok) return NextResponse.json({ error: checked.error }, { status: 400 });

    const { data, error } = await supabase
      .from('depreciation_conventions')
      .upsert({ ...checked.value, user_id: auth.userId }, { onConflict: 'user_id,tax_year' })
      .select('tax_year, convention')
      .single();
    if (error) {
      console.error('Depreciation conventions upsert error:', error);
      return NextResponse.json({ error: 'Failed to save the convention' }, { status: 500 });
    }
    return NextResponse.json({ success: true, convention: data });
  } catch (error) {
    if (error instanceof NextResponse) return error;
    console.error('Depreciation conventions API error:', error);
    return NextResponse.json({ error: 'Failed to save the convention' }, { status: 500 });
  }
}
