import { NextResponse } from 'next/server';
import { authenticateRequest } from '@/lib/auth';
import { getHostawayToken } from '@/lib/integrations/hostaway';
import {
  getServiceClient,
  requireIntegrationsPlan,
  upsertPmsConnection,
  disconnectPmsConnection,
  getPmsConnectionStatus,
} from '@/lib/integrations/pms-route-helpers';

export async function POST(request: Request) {
  try {
    const auth = await authenticateRequest();
    if (!auth.authenticated) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const supabase = getServiceClient();
    if (!supabase) return NextResponse.json({ error: 'Not configured' }, { status: 500 });

    const planError = await requireIntegrationsPlan(supabase, auth.userId);
    if (planError) return planError;

    const { account_id, api_key } = await request.json();
    if (!account_id || !api_key) return NextResponse.json({ error: 'Account ID and API Key required' }, { status: 400 });

    // Verify credentials
    try {
      await getHostawayToken(account_id, api_key);
    } catch (err) {
      const msg = String(err);
      if (msg.includes('429') || msg.includes('TOO_MANY')) {
        // Rate limited — credentials are likely fine, just save them
      } else {
        return NextResponse.json({ error: 'Invalid Hostaway credentials' }, { status: 400 });
      }
    }

    const error = await upsertPmsConnection(supabase, auth.userId, 'hostaway', 'hostaway_client_credentials', { account_id, api_key });

    if (error) return NextResponse.json({ error: 'Failed to save connection' }, { status: 500 });
    return NextResponse.json({ success: true, connected: true });
  } catch (error) {
    if (error instanceof NextResponse) return error;
    return NextResponse.json({ error: 'Server error' }, { status: 500 });
  }
}

export async function GET() {
  try {
    const auth = await authenticateRequest();
    if (!auth.authenticated) return NextResponse.json({ connected: false });
    const supabase = getServiceClient();
    if (!supabase) return NextResponse.json({ connected: false });

    return NextResponse.json(await getPmsConnectionStatus(supabase, auth.userId, 'hostaway', 'hostaway_listing_id', false));
  } catch (error) {
    if (error instanceof NextResponse) return error;
    return NextResponse.json({ connected: false });
  }
}

export async function DELETE() {
  try {
    const auth = await authenticateRequest();
    if (!auth.authenticated) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const supabase = getServiceClient();
    if (!supabase) return NextResponse.json({ error: 'Not configured' }, { status: 500 });

    await disconnectPmsConnection(supabase, auth.userId, 'hostaway');
    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof NextResponse) return error;
    return NextResponse.json({ error: 'Server error' }, { status: 500 });
  }
}
