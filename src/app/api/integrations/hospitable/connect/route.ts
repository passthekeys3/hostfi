import { NextResponse } from 'next/server';
import { authenticateRequest } from '@/lib/auth';
import { getServiceClient, getPmsConnectionStatus, disconnectPmsConnection } from '@/lib/integrations/pms-route-helpers';

/**
 * GET /api/integrations/hospitable/connect
 * Check connection status + count of synced properties
 */
export async function GET() {
  try {
    const auth = await authenticateRequest();
    if (!auth.authenticated) {
      return NextResponse.json({ connected: false });
    }

    const supabase = getServiceClient();
    if (!supabase) {
      return NextResponse.json({ connected: false });
    }

    return NextResponse.json(await getPmsConnectionStatus(supabase, auth.userId, 'hospitable', 'hospitable_property_id', true));
  } catch (error) {
    if (error instanceof NextResponse) return error;
    return NextResponse.json({ connected: false });
  }
}

/**
 * DELETE /api/integrations/hospitable/connect
 * Disconnect the Hospitable integration
 */
export async function DELETE() {
  try {
    const auth = await authenticateRequest();
    if (!auth.authenticated) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const supabase = getServiceClient();
    if (!supabase) {
      return NextResponse.json({ error: 'Not configured' }, { status: 500 });
    }

    await disconnectPmsConnection(supabase, auth.userId, 'hospitable');

    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof NextResponse) return error;
    return NextResponse.json({ error: 'Server error' }, { status: 500 });
  }
}
