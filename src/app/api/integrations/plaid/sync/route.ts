import { NextRequest, NextResponse } from 'next/server';
import { authenticateRequest } from '@/lib/auth';
import { createRateLimiter } from '@/lib/rate-limit';
import { PLAID_TOKEN_ELSEWHERE } from '@/lib/integrations/plaid-crypto';
import { isPlaidConfigured } from '@/lib/integrations/plaid';
import { check, syncBanks, type ServiceClient } from '@/lib/integrations/plaid-sync';
import { getServiceClient } from '@/lib/supabase/service';

export const maxDuration = 300;

const rateLimiter = createRateLimiter('plaid-sync', 5, 60_000);

/**
 * POST /api/integrations/plaid/sync
 * Import the host's new bank transactions now. The daily job does the same for everyone.
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await authenticateRequest();
    const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
    if (rateLimiter(ip)) {
      return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
    }

    const supabase = getServiceClient();
    if (!supabase) {
      return NextResponse.json({ error: 'Database not configured' }, { status: 500 });
    }

    if (!isPlaidConfigured()) {
      return NextResponse.json({ error: 'Plaid not configured' }, { status: 503 });
    }

    const outcome = await syncBanks(supabase, auth.userId);
    switch (outcome.status) {
      case 'no_bank':
        // Fallback to integration_connections for backwards compatibility
        return handleLegacySync(auth.userId, supabase);
      case 'busy':
        return NextResponse.json({ error: 'A sync is already running. Give it a minute, then try again.' }, { status: 409 });
      case 'no_property':
        return NextResponse.json({ error: 'Add a property first, then sync your transactions.', code: 'no_property' }, { status: 409 });
      case 'done':
        return NextResponse.json({ success: true, ...outcome.results });
    }
  } catch (error) {
    if (error instanceof NextResponse) return error;
    console.error(error);
    console.error('Plaid sync error:', error);
    return NextResponse.json({ error: 'Server error' }, { status: 500 });
  }
}

async function handleLegacySync(userId: string, supabase: ServiceClient) {
  // Check for legacy connection
  const { data: connection } = await supabase
    .from('integration_connections')
    .select('*')
    .eq('user_id', userId)
    .eq('provider', 'plaid')
    .eq('active', true)
    .single();

  if (!connection) {
    return NextResponse.json({
      error: 'No Plaid connection found. Connect your bank first.',
    }, { status: 404 });
  }

  // Already on plaid_items, but no bank there is active: it was disconnected or needs a new sign-in.
  if (connection.access_token === PLAID_TOKEN_ELSEWHERE) {
    return NextResponse.json({
      error: 'Your bank needs to be reconnected before it can sync.',
    }, { status: 409 });
  }

  // Migrate to plaid_items table. The token is copied as stored, so an encrypted one stays encrypted.
  const metadata = connection.metadata as Record<string, unknown>;
  check(await supabase.from('plaid_items').upsert({
    user_id: userId,
    item_id: metadata.item_id as string,
    access_token: connection.access_token,
    institution_name: metadata.institution_name as string,
    institution_id: metadata.institution_id as string,
    sync_cursor: metadata.sync_cursor as string || null,
    status: 'active',
  }, { onConflict: 'user_id,item_id' }));

  // Return success and prompt another sync
  return NextResponse.json({
    success: true,
    migrated: true,
    message: 'Migrated to new Plaid system. Please sync again.',
  });
}
