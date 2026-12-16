import { NextResponse } from 'next/server';
import { authenticateRequest } from '@/lib/auth';
import { verifyCredentials } from '@/lib/integrations/ownerrez';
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

    const { email, api_token } = await request.json();
    if (!email || !api_token) return NextResponse.json({ error: 'Email and API Token required' }, { status: 400 });

    const valid = await verifyCredentials(email, api_token);
    if (!valid) return NextResponse.json({ error: 'Invalid OwnerRez credentials' }, { status: 400 });

    const error = await upsertPmsConnection(supabase, auth.userId, 'ownerrez', 'ownerrez_basic_auth', { email, api_token });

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
    return NextResponse.json(await getPmsConnectionStatus(supabase, auth.userId, 'ownerrez', 'ownerrez_property_id', true));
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
    await disconnectPmsConnection(supabase, auth.userId, 'ownerrez');
    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof NextResponse) return error;
    return NextResponse.json({ error: 'Server error' }, { status: 500 });
  }
}
