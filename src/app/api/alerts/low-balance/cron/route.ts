import { NextRequest, NextResponse } from 'next/server';
import { getServiceClient } from '@/lib/supabase/service';
import { sendLowBalanceAlerts } from '@/lib/low-balance';
import { isPlaidConfigured } from '@/lib/integrations/plaid';

/**
 * GET / POST /api/alerts/low-balance/cron
 *
 * Daily job that emails hosts whose linked checking and savings balance is below the
 * level they set. Vercel Cron invokes GET with Authorization: Bearer <CRON_SECRET>.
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
    console.error('[low-balance/cron] CRON_SECRET not configured');
    return NextResponse.json({ error: 'Server misconfigured' }, { status: 500 });
  }
  if (request.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const supabase = getServiceClient();
  if (!supabase) return NextResponse.json({ error: 'Not configured' }, { status: 500 });

  if (!isPlaidConfigured()) {
    return NextResponse.json({ success: true, skipped: 'Plaid not configured' });
  }

  try {
    const summary = await sendLowBalanceAlerts(supabase, new Date().toISOString().slice(0, 10));
    return NextResponse.json({ success: true, ...summary });
  } catch (error) {
    console.error('[low-balance/cron] Failed:', error);
    return NextResponse.json({ error: 'Failed' }, { status: 500 });
  }
}
