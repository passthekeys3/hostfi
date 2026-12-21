import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { encryptCredentials } from '@/lib/crypto';
import { authenticateRequest } from '@/lib/auth';
import { loginUrlFor } from '@/lib/safe-next';
import { fetchUser } from '@/lib/integrations/hospitable';

function getServiceClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key);
}

/**
 * Hospitable OAuth Step 2: Exchange temporary code for access token
 * GET /api/integrations/hospitable/callback?code=xxx&state=xxx
 * 
 * Hospitable tokens:
 * - Access token expires in 12 hours
 * - Refresh token expires in 90 days
 */
export async function GET(request: NextRequest) {
  const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://hostfi.ai';
  const redirectBase = `${appUrl}/dashboard/integrations`;

  try {
    const code = request.nextUrl.searchParams.get('code');
    const stateParam = request.nextUrl.searchParams.get('state');
    const errorParam = request.nextUrl.searchParams.get('error');

    // User denied access
    if (errorParam) {
      return NextResponse.redirect(`${redirectBase}?hospitable=denied`);
    }

    if (!code || !stateParam) {
      return NextResponse.redirect(`${redirectBase}?hospitable=error&reason=missing_params`);
    }

    // CSRF validation: compare state param with cookie
    const cookieState = request.cookies.get('oauth_state')?.value;
    if (!cookieState || cookieState !== stateParam) {
      console.error('Hospitable OAuth CSRF validation failed: state mismatch');
      return NextResponse.redirect(`${redirectBase}?hospitable=error&reason=csrf_validation_failed`);
    }

    // Decode state
    let state: { userId: string; csrf: string; ts: number };
    try {
      state = JSON.parse(Buffer.from(stateParam, 'base64url').toString());
    } catch {
      return NextResponse.redirect(`${redirectBase}?hospitable=error&reason=invalid_state`);
    }

    // The signed-in user must be the one who started this connection
    let signedInUserId: string;
    try {
      signedInUserId = (await authenticateRequest()).userId;
    } catch {
      return NextResponse.redirect(`${appUrl}${loginUrlFor('/dashboard/integrations')}`);
    }
    if (signedInUserId !== state.userId) {
      console.error('Hospitable OAuth session mismatch');
      return NextResponse.redirect(`${redirectBase}?hospitable=error&reason=session_mismatch`);
    }

    // Check state isn't too old (15 min)
    if (Date.now() - state.ts > 15 * 60 * 1000) {
      return NextResponse.redirect(`${redirectBase}?hospitable=error&reason=expired`);
    }

    const clientId = process.env.HOSPITABLE_CLIENT_ID;
    const clientSecret = process.env.HOSPITABLE_CLIENT_SECRET;
    if (!clientId || !clientSecret) {
      return NextResponse.redirect(`${redirectBase}?hospitable=error&reason=not_configured`);
    }

    // Exchange code for access token
    const redirectUri = `${appUrl}/api/integrations/hospitable/callback`;
    const tokenRes = await fetch('https://auth.hospitable.com/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_id: clientId,
        client_secret: clientSecret,
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUri,
      }),
    });

    if (!tokenRes.ok) {
      const err = await tokenRes.text();
      console.error('Hospitable token exchange failed:', tokenRes.status, err);
      return NextResponse.redirect(`${redirectBase}?hospitable=error&reason=token_exchange`);
    }

    const tokenData = await tokenRes.json();
    const accessToken = tokenData.access_token;
    const refreshToken = tokenData.refresh_token;

    if (!accessToken || !refreshToken) {
      console.error('Hospitable token response missing tokens');
      return NextResponse.redirect(`${redirectBase}?hospitable=error&reason=no_token`);
    }

    // Calculate token expiry (12 hours = 43200 seconds)
    const expiresIn = tokenData.expires_in || 43200;
    const tokenExpiresAt = Date.now() + expiresIn * 1000;

    // Save connection
    const supabase = getServiceClient();
    if (!supabase) {
      return NextResponse.redirect(`${redirectBase}?hospitable=error&reason=db_error`);
    }

    const credentials = {
      access_token: accessToken,
      refresh_token: refreshToken,
      token_expires_at: tokenExpiresAt,
      connected_at: Date.now(),
    };

    // Fetch Hospitable user profile so we can match disconnect webhooks
    let hospitableUserId: string | undefined;
    try {
      const user = await fetchUser({ accessToken });
      hospitableUserId = user.id;
    } catch (err) {
      console.error('Failed to fetch Hospitable user profile:', err);
      // Non-blocking — connection still works, just webhook matching won't
    }

    const { error: dbError } = await supabase.from('integration_connections').upsert({
      user_id: state.userId,
      provider: 'hospitable',
      status: 'connected',
      credentials: process.env.CREDENTIALS_ENCRYPTION_KEY 
        ? encryptCredentials(credentials) 
        : credentials,
      access_token: accessToken,
      connected_at: new Date().toISOString(),
      metadata: { 
        oauth: true,
        token_expires_at: tokenExpiresAt,
        ...(hospitableUserId && { hospitable_user_id: hospitableUserId }),
      },
      active: true,
    }, { onConflict: 'user_id,provider' });

    if (dbError) {
      console.error('Hospitable DB save error:', dbError);
      return NextResponse.redirect(`${redirectBase}?hospitable=error&reason=db_error`);
    }

    const response = NextResponse.redirect(`${redirectBase}?hospitable=connected`);
    response.cookies.delete('oauth_state');
    return response;
  } catch (error) {
    console.error('Hospitable callback error:', error);
    return NextResponse.redirect(`${redirectBase}?hospitable=error`);
  }
}
