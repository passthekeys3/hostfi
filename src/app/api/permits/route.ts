import { NextRequest, NextResponse } from 'next/server';
import { authenticateRequest } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import type { PermitInput } from '@/lib/permits';
import { validateForUser } from '@/lib/permits-api';

// Permits are free on all plans (like occupancy tax), so there is no plan gate here.

/** GET /api/permits — the user's permits, soonest expiry first (no-expiry last). */
export async function GET() {
  try {
    const auth = await authenticateRequest();
    const supabase = await createClient();
    if (!supabase) return NextResponse.json({ error: 'Database not configured' }, { status: 503 });

    const { data, error } = await supabase
      .from('property_permits')
      .select('*')
      .eq('user_id', auth.userId)
      .order('expires_on', { ascending: true, nullsFirst: false });
    if (error) {
      console.error('Permits list error:', error);
      return NextResponse.json({ error: 'Failed to load permits' }, { status: 500 });
    }
    const permits = (data ?? []).map(row => ({
      ...row,
      renewal_fee: row.renewal_fee === null || row.renewal_fee === undefined ? null : Number(row.renewal_fee),
    }));
    return NextResponse.json({ permits });
  } catch (error) {
    if (error instanceof NextResponse) return error;
    console.error('Permits API error:', error);
    return NextResponse.json({ error: 'Failed to load permits' }, { status: 500 });
  }
}

/** POST /api/permits — add a permit. */
export async function POST(request: NextRequest) {
  try {
    const auth = await authenticateRequest();
    const supabase = await createClient();
    if (!supabase) return NextResponse.json({ error: 'Database not configured' }, { status: 503 });

    let body: PermitInput;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json({ error: 'Invalid body' }, { status: 400 });
    }

    const checked = await validateForUser(supabase, auth.userId, body);
    if ('response' in checked) return checked.response;

    const { data, error } = await supabase
      .from('property_permits')
      .insert({ ...checked.value, user_id: auth.userId })
      .select('*')
      .single();
    if (error) {
      console.error('Permit insert error:', error);
      return NextResponse.json({ error: 'Failed to save permit' }, { status: 500 });
    }
    return NextResponse.json({ success: true, permit: data }, { status: 201 });
  } catch (error) {
    if (error instanceof NextResponse) return error;
    console.error('Permits API error:', error);
    return NextResponse.json({ error: 'Failed to save permit' }, { status: 500 });
  }
}
