import { NextRequest, NextResponse } from 'next/server';
import { exchangeSlackCode } from '@/lib/integrations/slack';
import { tokenColumns } from '@/lib/crypto';
import { authenticateRequest } from '@/lib/auth';
import { loginUrlFor } from '@/lib/safe-next';

/**
 * GET /api/integrations/slack/callback — Slack OAuth callback
 */
export async function GET(request: NextRequest) {
  try {
    const code = request.nextUrl.searchParams.get('code');
    const state = request.nextUrl.searchParams.get('state');
    const error = request.nextUrl.searchParams.get('error');

    if (error) {
      return NextResponse.redirect(
        new URL(`/dashboard/integrations?error=${encodeURIComponent(error)}`, request.url)
      );
    }

    if (!code || !state) {
      return NextResponse.redirect(
        new URL('/dashboard/integrations?error=missing_params', request.url)
      );
    }

    // CSRF validation: compare state param with cookie
    const cookieState = request.cookies.get('oauth_state')?.value;
    if (!cookieState || cookieState !== state) {
      console.error('Slack OAuth CSRF validation failed: state mismatch');
      return NextResponse.redirect(
        new URL('/dashboard/integrations?error=csrf_validation_failed', request.url)
      );
    }

    let stateData: { userId: string; nonce: string };
    try {
      stateData = JSON.parse(Buffer.from(state, 'base64url').toString());
    } catch (error) {
      console.error('Invalid Slack OAuth state:', error);
      return NextResponse.redirect(
        new URL('/dashboard/integrations?error=invalid_state', request.url)
      );
    }

    // Session verification: ensure the current user matches who started the flow
    try {
      const auth = await authenticateRequest();
      if (auth.userId !== stateData.userId) {
        console.error('Slack OAuth session mismatch: expected', stateData.userId, 'got', auth.userId);
        return NextResponse.redirect(
          new URL('/dashboard/integrations?error=session_mismatch', request.url)
        );
      }
    } catch {
      return NextResponse.redirect(
        new URL(loginUrlFor('/dashboard/integrations'), request.url)
      );
    }

    const slackData = await exchangeSlackCode(code);

    // Store bot token + team info in Supabase
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

    if (supabaseUrl && serviceKey) {
      const { createClient } = await import('@supabase/supabase-js');
      const supabase = createClient(supabaseUrl, serviceKey);

      const { error: saveError } = await supabase.from('integration_connections').upsert({
        user_id: stateData.userId,
        provider: 'slack',
        status: 'connected',
        ...tokenColumns({ access_token: slackData.access_token }),
        metadata: {
          team_id: slackData.team.id,
          team_name: slackData.team.name,
          bot_user_id: slackData.bot_user_id,
          slack_user_id: slackData.slack_user_id,
        },
        active: true,
      }, { onConflict: 'user_id,provider' });
      if (saveError) {
        console.error('Slack connection not saved:', saveError.message);
        throw new Error('Could not save your Slack connection. Please try again.');
      }
    }

    // Clear the OAuth state cookie
    const response = NextResponse.redirect(
      new URL('/dashboard/integrations?connected=slack', request.url)
    );
    response.cookies.delete('oauth_state');
    return response;
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    console.error('Slack OAuth callback error:', message);
    return NextResponse.redirect(
      new URL(`/dashboard/integrations?error=${encodeURIComponent(message)}`, request.url)
    );
  }
}
