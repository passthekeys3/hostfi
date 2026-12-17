import { NextRequest, NextResponse } from 'next/server';
import { authenticateRequest } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import type { MileageInput } from '@/lib/mileage';
import { validateForUser } from '@/lib/mileage-api';

/** GET /api/mileage — the user's mileage log, optionally for one year (?year=YYYY). Free on all plans. */
export async function GET(request: NextRequest) {
  try {
    const auth = await authenticateRequest();
    const supabase = await createClient();
    if (!supabase) return NextResponse.json({ error: 'Database not configured' }, { status: 503 });

    const yearParam = request.nextUrl.searchParams.get('year');
    let query = supabase
      .from('mileage_trips')
      .select('*')
      .eq('user_id', auth.userId);
    if (yearParam !== null) {
      if (!/^\d{4}$/.test(yearParam)) return NextResponse.json({ error: 'Invalid year' }, { status: 400 });
      query = query.gte('trip_date', `${yearParam}-01-01`).lte('trip_date', `${yearParam}-12-31`);
    }
    const { data, error } = await query.order('trip_date', { ascending: false });
    if (error) {
      console.error('Mileage list error:', error);
      return NextResponse.json({ error: 'Failed to load trips' }, { status: 500 });
    }
    return NextResponse.json({ trips: data ?? [] });
  } catch (error) {
    if (error instanceof NextResponse) return error;
    console.error('Mileage API error:', error);
    return NextResponse.json({ error: 'Failed to load trips' }, { status: 500 });
  }
}

/** POST /api/mileage — log a trip. */
export async function POST(request: NextRequest) {
  try {
    const auth = await authenticateRequest();
    const supabase = await createClient();
    if (!supabase) return NextResponse.json({ error: 'Database not configured' }, { status: 503 });

    let body: MileageInput;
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
      .from('mileage_trips')
      .insert({ ...checked.value, user_id: auth.userId })
      .select('*')
      .single();
    if (error) {
      console.error('Mileage insert error:', error);
      return NextResponse.json({ error: 'Failed to log trip' }, { status: 500 });
    }
    return NextResponse.json({ success: true, trip: data }, { status: 201 });
  } catch (error) {
    if (error instanceof NextResponse) return error;
    console.error('Mileage API error:', error);
    return NextResponse.json({ error: 'Failed to log trip' }, { status: 500 });
  }
}
