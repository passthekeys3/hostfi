import { NextRequest, NextResponse } from 'next/server';
import { getServiceClient } from '@/lib/supabase/service';
import { addRecurringExpenses } from '@/lib/recurring-job';
import { todayString } from '@/lib/permits';

/**
 * GET / POST /api/expenses/recurring/cron
 *
 * Daily job that adds the next expense for each recurring one that has come due.
 * Vercel Cron invokes GET with Authorization: Bearer <CRON_SECRET>.
 */
export async function GET(request: NextRequest) {
  return handle(request);
}

export async function POST(request: NextRequest) {
  return handle(request);
}

async function handle(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) {
    console.error('[expenses/recurring/cron] CRON_SECRET not configured');
    return NextResponse.json({ error: 'Server misconfigured' }, { status: 500 });
  }
  if (request.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const supabase = getServiceClient();
  if (!supabase) return NextResponse.json({ error: 'Not configured' }, { status: 500 });

  try {
    const summary = await addRecurringExpenses(supabase, todayString());
    return NextResponse.json({ success: true, ...summary });
  } catch (error) {
    console.error('[expenses/recurring/cron] Failed:', error);
    return NextResponse.json({ error: 'Failed' }, { status: 500 });
  }
}
