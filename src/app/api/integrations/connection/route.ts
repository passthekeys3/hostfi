import { NextRequest, NextResponse } from 'next/server';
import { authenticateRequest } from '@/lib/auth';
import { getServiceClient } from '@/lib/supabase/service';

/**
 * Changes the browser may make to the signed-in user's own connections. The table itself is
 * read-only for browsers, because its metadata decides whose bookings and bank data are imported.
 */
const DISCONNECTABLE = ['slack', 'google_sheets', 'google_drive'];

const SLACK_TEXT_FIELDS = ['expense_channel_id', 'expense_channel_name', 'alert_channel_id', 'alert_channel_name'] as const;

/** PATCH: save Slack channel and notification settings. */
export async function PATCH(request: NextRequest) {
  try {
    const auth = await authenticateRequest();
    const supabase = getServiceClient();
    if (!supabase) return NextResponse.json({ error: 'Database not configured' }, { status: 500 });

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const settings: Record<string, unknown> = {};
    for (const field of SLACK_TEXT_FIELDS) {
      const value = body?.[field];
      if (typeof value !== 'string' || value.length > 200) {
        return NextResponse.json({ error: `${field} is required` }, { status: 400 });
      }
      settings[field] = value;
    }
    const notifications = body?.notifications;
    if (typeof notifications !== 'object' || notifications === null || Array.isArray(notifications)) {
      return NextResponse.json({ error: 'notifications is required' }, { status: 400 });
    }
    settings.notifications = Object.fromEntries(
      Object.entries(notifications).filter(([, on]) => typeof on === 'boolean').slice(0, 50)
    );

    const { data: connection, error: readError } = await supabase
      .from('integration_connections')
      .select('metadata')
      .eq('user_id', auth.userId)
      .eq('provider', 'slack')
      .eq('active', true)
      .maybeSingle();
    if (readError) throw readError;
    if (!connection) return NextResponse.json({ error: 'Slack is not connected' }, { status: 404 });

    const { error } = await supabase
      .from('integration_connections')
      .update({ metadata: { ...connection.metadata, ...settings } })
      .eq('user_id', auth.userId)
      .eq('provider', 'slack');
    if (error) throw error;
    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof NextResponse) return error;
    console.error('Saving Slack settings failed:', error);
    return NextResponse.json({ error: 'Failed to save settings' }, { status: 500 });
  }
}

/** DELETE ?provider=slack: disconnect, and forget the saved tokens. */
export async function DELETE(request: NextRequest) {
  try {
    const auth = await authenticateRequest();
    const supabase = getServiceClient();
    if (!supabase) return NextResponse.json({ error: 'Database not configured' }, { status: 500 });

    const provider = request.nextUrl.searchParams.get('provider') ?? '';
    if (!DISCONNECTABLE.includes(provider)) {
      return NextResponse.json({ error: 'Unknown provider' }, { status: 400 });
    }

    const { error } = await supabase
      .from('integration_connections')
      .update({ active: false, status: 'disconnected', credentials: null, access_token: 'disconnected', refresh_token: null })
      .eq('user_id', auth.userId)
      .eq('provider', provider);
    if (error) throw error;
    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof NextResponse) return error;
    console.error('Disconnect failed:', error);
    return NextResponse.json({ error: 'Failed to disconnect' }, { status: 500 });
  }
}
