import { NextRequest, NextResponse } from 'next/server';
import { authenticateRequest } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import type { ParticipationInput } from '@/lib/str-loophole';
import { requireTaxPlan, validateForUser } from '@/lib/participation-api';

/** GET /api/participation — the user's hours log, optionally for one year (?year=YYYY). */
export async function GET(request: NextRequest) {
  try {
    const auth = await authenticateRequest();
    const supabase = await createClient();
    if (!supabase) return NextResponse.json({ error: 'Database not configured' }, { status: 503 });

    const blocked = await requireTaxPlan(supabase, auth.userId);
    if (blocked) return blocked;

    const yearParam = request.nextUrl.searchParams.get('year');
    let query = supabase
      .from('participation_hours')
      .select('*')
      .eq('user_id', auth.userId);
    if (yearParam !== null) {
      if (!/^\d{4}$/.test(yearParam)) return NextResponse.json({ error: 'Invalid year' }, { status: 400 });
      query = query.gte('work_date', `${yearParam}-01-01`).lte('work_date', `${yearParam}-12-31`);
    }
    const { data, error } = await query.order('work_date', { ascending: false });
    if (error) {
      console.error('Participation list error:', error);
      return NextResponse.json({ error: 'Failed to load hours' }, { status: 500 });
    }
    return NextResponse.json({ entries: data ?? [] });
  } catch (error) {
    if (error instanceof NextResponse) return error;
    console.error('Participation API error:', error);
    return NextResponse.json({ error: 'Failed to load hours' }, { status: 500 });
  }
}

/** POST /api/participation — log hours. */
export async function POST(request: NextRequest) {
  try {
    const auth = await authenticateRequest();
    const supabase = await createClient();
    if (!supabase) return NextResponse.json({ error: 'Database not configured' }, { status: 503 });

    const blocked = await requireTaxPlan(supabase, auth.userId);
    if (blocked) return blocked;

    let body: ParticipationInput;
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
      .from('participation_hours')
      .insert({ ...checked.value, user_id: auth.userId })
      .select('*')
      .single();
    if (error) {
      console.error('Participation insert error:', error);
      return NextResponse.json({ error: 'Failed to log hours' }, { status: 500 });
    }
    return NextResponse.json({ success: true, entry: data }, { status: 201 });
  } catch (error) {
    if (error instanceof NextResponse) return error;
    console.error('Participation API error:', error);
    return NextResponse.json({ error: 'Failed to log hours' }, { status: 500 });
  }
}
