import { NextRequest, NextResponse } from 'next/server';
import { getServiceClient } from '@/lib/supabase/service';
import { isPlaidConfigured } from '@/lib/integrations/plaid';
import { syncAllBanks } from '@/lib/integrations/plaid-sync';

export const maxDuration = 300;

/**
 * GET / POST /api/integrations/plaid/cron
 *
 * Daily job that imports new bank transactions for every host on a paid plan. It runs before the
 * recurring expense and bill reminder jobs, so those see what was already paid. Vercel Cron invokes GET with Authorization: Bearer <CRON_SECRET>.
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
    console.error('[plaid/cron] CRON_SECRET not configured');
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
    const summary = await syncAllBanks(supabase, 200_000);
    return NextResponse.json({ success: true, ...summary });
  } catch (error) {
    console.error('[plaid/cron] Failed:', error);
    return NextResponse.json({ error: 'Failed' }, { status: 500 });
  }
}
