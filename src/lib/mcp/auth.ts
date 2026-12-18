import { createClient, type SupabaseClient } from '@supabase/supabase-js';

/**
 * Sign-in for the HostFi MCP connector.
 *
 * Connected apps send a Supabase Auth access token (issued through Supabase's OAuth server after the
 * host approves the app). We check it with Supabase Auth, then run every query with that same token,
 * so row-level security limits the connector to the host's own rows. The service role is never used
 * here. Tokens issued to apps also carry a client_id claim, and the database refuses them writes and
 * credential tables (migration 20270103_oauth_client_token_limits.sql).
 */

export interface McpSession {
  userId: string;
  email: string | null;
  /** The OAuth app the token was issued to, or null for a normal HostFi session token. */
  clientId: string | null;
  supabase: SupabaseClient;
}

export function appUrl(): string {
  return (process.env.NEXT_PUBLIC_APP_URL || 'https://hostfi.ai').replace(/\/+$/, '');
}

export function mcpResourceUrl(): string {
  return `${appUrl()}/api/mcp`;
}

/** Where clients find out which authorization server to use (RFC 9728). */
export function resourceMetadataUrl(): string {
  return `${appUrl()}/.well-known/oauth-protected-resource/api/mcp`;
}

export function bearerToken(request: Request): string | null {
  const header = request.headers.get('authorization') || '';
  const match = /^Bearer\s+(.+)$/i.exec(header);
  const token = match?.[1]?.trim();
  return token ? token : null;
}

/** Reads the client_id claim of a token that Supabase Auth has already accepted. */
export function clientIdFromToken(token: string): string | null {
  try {
    const payload = token.split('.')[1];
    if (!payload) return null;
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { client_id?: unknown };
    return typeof claims.client_id === 'string' && claims.client_id ? claims.client_id : null;
  } catch {
    return null;
  }
}

export function unauthorized(message: string): Response {
  return new Response(JSON.stringify({ error: 'unauthorized', error_description: message }), {
    status: 401,
    headers: {
      'Content-Type': 'application/json',
      'WWW-Authenticate': `Bearer resource_metadata="${resourceMetadataUrl()}"`,
      'Cache-Control': 'no-store',
    },
  });
}

export async function authenticateMcp(request: Request): Promise<McpSession | { response: Response }> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) {
    return { response: new Response(JSON.stringify({ error: 'not_configured' }), { status: 503, headers: { 'Content-Type': 'application/json' } }) };
  }

  const token = bearerToken(request);
  if (!token) return { response: unauthorized('Sign in to HostFi to use this connector.') };

  const supabase = createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data.user) return { response: unauthorized('The access token is invalid or has expired.') };

  return {
    userId: data.user.id,
    email: data.user.email ?? null,
    clientId: clientIdFromToken(token),
    supabase,
  };
}
