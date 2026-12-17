/**
 * Shared scaffolding for PMS integration API routes (hostaway, guesty, lodgify,
 * ownerrez, hospitable, hospitable-connect).
 *
 * Only the pieces that were byte-for-byte equivalent across providers live here.
 * Provider-specific logic (API calls, field mapping, webhook signature
 * verification) intentionally stays in each route.
 */
import { NextResponse, type NextRequest } from 'next/server';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { authenticateRequest } from '@/lib/auth';
import { canAccessFeature, type Plan } from '@/lib/feature-gates';
import { getUserAllowance, reconcileBillingBestEffort, type UserAllowance } from '@/lib/property-billing';

export { isPropertyLimitError } from '@/lib/property-billing';
import { encryptCredentials } from '@/lib/crypto';

/** Service-role Supabase client (no extra auth options), or null when env is missing. */
export function getServiceClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key);
}

type ServiceClient = SupabaseClient;

/**
 * Server-side plan check: Integrations require a Pro plan.
 * Returns a 403 response when the user's plan does not allow integrations, else null.
 */
export async function requireIntegrationsPlan(supabase: ServiceClient, userId: string): Promise<NextResponse | null> {
  const { data: profile } = await supabase
    .from('profiles')
    .select('plan')
    .eq('id', userId)
    .single();
  const userPlan = (profile?.plan || 'free') as Plan;
  if (!canAccessFeature(userPlan, 'integrations')) {
    return NextResponse.json({ error: 'Integrations require a Pro plan.' }, { status: 403 });
  }
  return null;
}

/** Upsert an integration_connections row for a PMS that stores (optionally encrypted) credentials. */
export async function upsertPmsConnection(
  supabase: ServiceClient,
  userId: string,
  provider: string,
  accessToken: string,
  credentials: Record<string, unknown>,
) {
  const { error } = await supabase.from('integration_connections').upsert({
    user_id: userId,
    provider,
    status: 'connected',
    credentials: process.env.CREDENTIALS_ENCRYPTION_KEY ? encryptCredentials(credentials) : credentials,
    connected_at: new Date().toISOString(),
    access_token: accessToken,
    metadata: {},
    active: true,
  }, { onConflict: 'user_id,provider' });
  return error;
}

/** Clears credentials and marks the user's connection for `provider` as disconnected. */
export async function disconnectPmsConnection(supabase: ServiceClient, userId: string, provider: string) {
  await supabase.from('integration_connections').update({ status: 'disconnected', credentials: null, active: false })
    .eq('user_id', userId).eq('provider', provider);
}

/**
 * Connection status + count of synced properties (GET handlers).
 * `requireCredentials` selects the credentials column and requires it to be present.
 */
export async function getPmsConnectionStatus(
  supabase: ServiceClient,
  userId: string,
  provider: string,
  propertyIdColumn: string,
  requireCredentials: boolean,
) {
  const { data } = await supabase.from('integration_connections')
    .select(requireCredentials ? 'status, connected_at, active, credentials' : 'status, connected_at, active')
    .eq('user_id', userId).eq('provider', provider).single();

  const row = data as { status?: string; connected_at?: string; active?: boolean; credentials?: unknown } | null;
  const isConnected = requireCredentials
    ? !!row && (row.status === 'connected' || row.active === true) && !!row.credentials
    : (row?.status === 'connected' || row?.active === true) && !!row;

  let syncedCount = 0;
  if (isConnected) {
    const { count } = await supabase.from('properties')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)
      .not(propertyIdColumn, 'is', null);
    syncedCount = count || 0;
  }

  return { connected: isConnected, connectedAt: row?.connected_at || null, syncedCount };
}

/**
 * Sync auth: cron call (CRON_SECRET bearer + x-cron-user-id header) or an authenticated user.
 * Returns `{ userId }` or `{ response }` (401) to return directly.
 */
export async function resolveSyncUserId(request: NextRequest): Promise<{ userId: string } | { response: NextResponse }> {
  const cronSecret = process.env.CRON_SECRET;
  const authHeader = request.headers.get('authorization');
  const cronUserId = request.headers.get('x-cron-user-id');
  const isCronCall = Boolean(cronSecret && authHeader === `Bearer ${cronSecret}` && cronUserId);

  if (isCronCall) {
    return { userId: cronUserId! };
  }
  const auth = await authenticateRequest();
  if (!auth.authenticated) return { response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) };
  return { userId: auth.userId };
}

/**
 * Load the user's active connection for `provider` and decrypt its credentials.
 * Returns `{ rawCreds }` or `{ response }` (400 not connected / 500 unreadable).
 */
export async function loadPmsCredentials(
  supabase: ServiceClient,
  userId: string,
  provider: string,
  label: string,
): Promise<{ rawCreds: Record<string, string> } | { response: NextResponse }> {
  const { data: connection } = await supabase.from('integration_connections')
    .select('credentials, active, status')
    .eq('user_id', userId)
    .eq('provider', provider)
    .single();

  if (!connection?.credentials || (connection.status !== 'connected' && connection.active !== true)) {
    return { response: NextResponse.json({ error: `${label} not connected` }, { status: 400 }) };
  }

  const { readCredentials } = await import('@/lib/crypto');
  const rawCreds = readCredentials(connection.credentials);
  if (!rawCreds) {
    return { response: NextResponse.json({ error: `Failed to read ${label} credentials` }, { status: 500 }) };
  }
  return { rawCreds };
}

/**
 * The user's property allowance (`max` is the most properties they may have; `billable` means
 * properties above the included count are charged on their Stripe subscription).
 */
export async function getUserPropertyAllowance(supabase: ServiceClient, userId: string): Promise<UserAllowance> {
  return getUserAllowance(supabase, userId);
}

/**
 * Call once at the end of a PMS property sync. When the account is billable, bring the Stripe
 * extra-property line in line with the billed (not inactive) property count. A sync can add
 * properties and also switch existing ones between active and inactive, and PMS webhooks change
 * status between syncs, so this runs after every sync, not only when something was imported; it
 * changes nothing in Stripe when the quantity is already right. Best effort: a Stripe failure is
 * logged and never fails the sync (the next sync or subscription event retries it).
 */
export async function reconcileBillingAfterPmsImport(
  supabase: ServiceClient,
  userId: string,
  allowance: Pick<UserAllowance, 'billable'>,
): Promise<void> {
  if (!allowance.billable) return;
  await reconcileBillingBestEffort(supabase, userId);
}

/**
 * True when a provider rejected the saved credentials for good: the host has to reconnect, and
 * retrying changes nothing. Rate limits, 5xx and network errors are NOT rejections, and neither
 * is a 404 (that points at our request, not the host's key). Matches the error messages thrown by
 * the Guesty, Hostaway, Lodgify and Hospitable clients.
 */
export function isCredentialRejection(error: unknown): boolean {
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  return (
    /token error \((400|401|403)\)/.test(message) ||          // Guesty, Hostaway: invalid client id / secret
    /Lodgify API error \((401|403)\b/.test(message) ||        // Lodgify: key rejected
    /refresh token expired/.test(message) ||                    // Hospitable: 90-day refresh token ran out
    /token refresh failed \((400|401)\)/.test(message)         // Hospitable: refresh token no longer valid
  );
}

/**
 * Stop syncing a connection whose credentials the provider rejected. The daily cron only picks up
 * status 'connected' + active, and the Integrations page shows an inactive connection as not
 * connected, so the host sees "Connect" again instead of a sync that fails every day.
 */
export async function markPmsNeedsReconnect(supabase: ServiceClient, userId: string, provider: string) {
  const { error } = await supabase.from('integration_connections')
    .update({ status: 'expired', active: false })
    .eq('user_id', userId)
    .eq('provider', provider);
  if (error) console.error(`[${provider}] Could not mark the connection as needing a reconnect:`, error);
}

/** Stamp last_synced_at on the user's connection for `provider`. */
export async function markPmsSynced(supabase: ServiceClient, userId: string, provider: string) {
  await supabase.from('integration_connections').update({ last_synced_at: new Date().toISOString() })
    .eq('user_id', userId).eq('provider', provider);
}
