/**
 * GET /api/integrations/hospitable-connect/callback - OAuth callback after user connects OTA
 * 
 * This is where Hospitable redirects after the user connects their Airbnb/VRBO.
 * The redirect URL we provide to Hospitable includes query params we can use.
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { createClient as createClientBrowser } from '@/lib/supabase/server';
import { loginUrlFor } from '@/lib/safe-next';

function getServiceClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key);
}

export async function GET(request: NextRequest) {
  const searchParams = request.nextUrl.searchParams;
  const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://hostfi.ai';

  try {
    // Get current user from session
    const supabaseBrowser = await createClientBrowser();
    if (!supabaseBrowser) {
      // Redirect with error if Supabase not configured
      return NextResponse.redirect(`${appUrl}/dashboard/integrations?hospitable_connect=error&reason=not_configured`);
    }

    const { data: { user } } = await supabaseBrowser.auth.getUser();
    if (!user) {
      // User not logged in — redirect to login with return URL
      return NextResponse.redirect(`${appUrl}${loginUrlFor('/dashboard/integrations?hospitable_connect=connected')}`);
    }

    // Get service client for DB updates
    const supabase = getServiceClient();
    if (!supabase) {
      return NextResponse.redirect(`${appUrl}/dashboard/integrations?hospitable_connect=error&reason=db_error`);
    }

    // Hospitable may include these params (from their docs). Its customer_id is ignored on purpose:
    // anyone can edit this address, and the id decides whose bookings are imported.
    const channelId = searchParams.get('channel_id');
    const error = searchParams.get('error');

    // Check for error from Hospitable
    if (error) {
      console.error('Hospitable Connect callback error:', error);
      return NextResponse.redirect(`${appUrl}/dashboard/integrations?hospitable_connect=error&reason=${encodeURIComponent(error)}`);
    }

    // Fetch existing metadata to merge (don't overwrite customer_id)
    const { data: existingConn } = await supabase
      .from('integration_connections')
      .select('metadata')
      .eq('user_id', user.id)
      .eq('provider', 'hospitable_connect')
      .single();

    const existingMeta = existingConn?.metadata || {};

    // Mark connection as connected
    const { error: updateError } = await supabase
      .from('integration_connections')
      .update({
        status: 'connected',
        active: true,
        connected_at: new Date().toISOString(),
        metadata: {
          ...existingMeta,
          hospitable_connect_customer_id: existingMeta.hospitable_connect_customer_id || user.id,
          ...(channelId && { last_channel_id: channelId }),
          connected_at: new Date().toISOString(),
        },
      })
      .eq('user_id', user.id)
      .eq('provider', 'hospitable_connect');

    if (updateError) {
      console.error('Failed to update connection status:', updateError);
      return NextResponse.redirect(`${appUrl}/dashboard/integrations?hospitable_connect=error&reason=db_error`);
    }

    // Redirect to integrations page with success
    return NextResponse.redirect(`${appUrl}/dashboard/integrations?hospitable_connect=connected`);
  } catch (error) {
    console.error('Hospitable Connect callback error:', error);
    return NextResponse.redirect(`${appUrl}/dashboard/integrations?hospitable_connect=error&reason=unknown`);
  }
}
