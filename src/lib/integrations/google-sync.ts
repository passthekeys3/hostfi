/**
 * Server-side Google sync helpers
 * Handles getting user tokens, refreshing if needed, and syncing to Sheets/Drive
 */

import { createClient as createSupabaseClient } from '@supabase/supabase-js';
import { appendRows, MissingTabError, readRows, refreshGoogleToken, uploadToDrive, createDriveFolder, writeCell } from './google';
import { EXPENSE_HEADERS, ID_HEADER, missingFromSheet, toSheetRow, type SheetExpense } from './sheet-rows';
import { fetchAll } from '@/lib/fetch-all';
import { readCredentials, tokenColumns } from '@/lib/crypto';

type GoogleProvider = 'google_sheets' | 'google_drive';

interface GoogleConnection {
  accessToken: string;
  refreshToken: string;
  metadata: Record<string, unknown>;
}

function getSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createSupabaseClient(url, key);
}

/**
 * Get a user's Google connection, refreshing token if needed
 */
async function getGoogleConnection(
  userId: string,
  provider: GoogleProvider
): Promise<GoogleConnection | null> {
  const supabase = getSupabase();
  if (!supabase) return null;

  const { data: connection, error } = await supabase
    .from('integration_connections')
    .select('*')
    .eq('user_id', userId)
    .eq('provider', provider)
    .eq('active', true)
    .single();

  if (error || !connection) return null;

  // Read credentials through decryption layer
  const creds = readCredentials(connection.credentials);
  let accessToken = creds?.access_token || connection.access_token;
  const refreshToken = creds?.refresh_token || connection.refresh_token;
  const metadata = (connection.metadata || {}) as Record<string, unknown>;
  const tokenExpiresAt = connection.token_expires_at
    ? new Date(connection.token_expires_at).getTime()
    : 0;

  // Refresh token if expired or expiring within 1 minute
  if (tokenExpiresAt && Date.now() > tokenExpiresAt - 60_000) {
    try {
      const refreshed = await refreshGoogleToken(refreshToken);
      accessToken = refreshed.access_token;

      const newExpiresAt = new Date(Date.now() + refreshed.expires_in * 1000).toISOString();

      await supabase
        .from('integration_connections')
        .update({
          ...tokenColumns({ access_token: refreshed.access_token, refresh_token: refreshToken }),
          token_expires_at: newExpiresAt,
        })
        .eq('user_id', userId)
        .eq('provider', provider);
    } catch (error) {
      // Token refresh failed - connection may need to be re-authorized
      console.error('Google token refresh failed:', error);
      return null;
    }
  }

  return {
    accessToken,
    refreshToken,
    metadata,
  };
}

interface ExpenseRow {
  id: string;
  date: string;
  category: string;
  amount: number | string;
  vendor: string | null;
  description: string | null;
  notes: string | null;
  properties: { name: string } | { name: string }[] | null;
}

function toSheetExpense(row: ExpenseRow): SheetExpense {
  const property = Array.isArray(row.properties) ? row.properties[0] : row.properties;
  return {
    id: row.id,
    date: row.date,
    property_name: property?.name || 'Unknown',
    category: row.category,
    amount: Number(row.amount),
    description: row.description || row.vendor || '',
    notes: row.notes || '',
  };
}

export type SheetsSyncResult =
  | { ok: true; added: number }
  | { ok: false; reason: 'not_connected' | 'no_tab' | 'failed' };

/**
 * Adds the host's expenses that aren't in their spreadsheet yet: all of them, or only `expenseId`.
 * Safe to repeat. Rows already there are never changed.
 */
export async function syncExpensesToSheets(userId: string, expenseId?: string): Promise<SheetsSyncResult> {
  try {
    const connection = await getGoogleConnection(userId, 'google_sheets');
    const supabase = getSupabase();
    const spreadsheetId = connection?.metadata.spreadsheet_id as string | undefined;
    if (!connection || !supabase || !spreadsheetId) return { ok: false, reason: 'not_connected' };

    const { rows } = await fetchAll<ExpenseRow>((from, to) => {
      const query = supabase
        .from('expenses')
        .select('id, date, category, amount, vendor, description, notes, properties(name)')
        .eq('user_id', userId);
      return (expenseId ? query.eq('id', expenseId) : query)
        .order('date', { ascending: false })
        .order('id')
        .range(from, to);
    });

    const existing = await readRows(connection.accessToken, spreadsheetId, 'Expenses!A:H');
    const missing = missingFromSheet(existing, rows.map(toSheetExpense), !expenseId).reverse(); // Oldest first
    if (missing.length > 0) {
      await appendRows(connection.accessToken, spreadsheetId, 'Expenses', missing.map(toSheetRow));
      // Our own sheets from before the id column have no title for it.
      if (existing[0]?.[0] === EXPENSE_HEADERS[0] && !existing[0][EXPENSE_HEADERS.indexOf(ID_HEADER)]) {
        await writeCell(connection.accessToken, spreadsheetId, 'Expenses!H1', ID_HEADER)
          .catch(err => console.error('Could not title the id column:', err));
      }
    }

    await supabase
      .from('integration_connections')
      .update({ metadata: { ...connection.metadata, last_synced: new Date().toISOString() } })
      .eq('user_id', userId)
      .eq('provider', 'google_sheets');

    return { ok: true, added: missing.length };
  } catch (err) {
    console.error('Google Sheets sync error:', err);
    return { ok: false, reason: err instanceof MissingTabError ? 'no_tab' : 'failed' };
  }
}

/**
 * Ensure the HostFi root folder exists in Google Drive
 * Returns folderId
 */
async function ensureHostFiFolder(
  userId: string,
  accessToken: string,
  metadata: Record<string, unknown>
): Promise<string | null> {
  const supabase = getSupabase();
  if (!supabase) return null;

  // Check if we already have the folder ID cached
  if (metadata.hostfi_folder_id) {
    return metadata.hostfi_folder_id as string;
  }

  try {
    const { folderId } = await createDriveFolder(accessToken, 'HostFi');

    // Cache the folder ID
    await supabase
      .from('integration_connections')
      .update({ metadata: { ...metadata, hostfi_folder_id: folderId } })
      .eq('user_id', userId)
      .eq('provider', 'google_drive');

    return folderId;
  } catch (error) {
    console.error('Failed to create HostFi folder in Drive:', error);
    return null;
  }
}

/**
 * Ensure a property subfolder exists
 */
async function ensurePropertyFolder(
  userId: string,
  accessToken: string,
  metadata: Record<string, unknown>,
  propertyName: string,
  parentFolderId: string
): Promise<string | null> {
  const supabase = getSupabase();
  if (!supabase) return null;

  // Sanitize property name for folder
  const safeName = propertyName.replace(/[<>:"/\\|?*]/g, '_').slice(0, 100);
  const folderKey = `property_folder_${safeName}`;

  // Check cache
  if (metadata[folderKey]) {
    return metadata[folderKey] as string;
  }

  try {
    const { folderId } = await createDriveFolder(accessToken, safeName, parentFolderId);

    // Cache the folder ID
    await supabase
      .from('integration_connections')
      .update({ metadata: { ...metadata, [folderKey]: folderId } })
      .eq('user_id', userId)
      .eq('provider', 'google_drive');

    return folderId;
  } catch (error) {
    console.error('Failed to create property folder in Drive:', error);
    return null;
  }
}

/**
 * Upload a receipt to Google Drive
 * Organizes by: HostFi / [Property Name] / receipts
 */
export async function backupReceiptToDrive(
  userId: string,
  fileName: string,
  mimeType: string,
  content: Buffer,
  propertyName?: string
): Promise<{ fileId: string; webViewLink: string } | null> {
  try {
    const connection = await getGoogleConnection(userId, 'google_drive');
    if (!connection) return null;

    // Ensure HostFi root folder exists
    const rootFolderId = await ensureHostFiFolder(userId, connection.accessToken, connection.metadata);
    if (!rootFolderId) return null;

    // Determine target folder
    let targetFolderId = rootFolderId;
    if (propertyName) {
      const propertyFolderId = await ensurePropertyFolder(
        userId,
        connection.accessToken,
        connection.metadata,
        propertyName,
        rootFolderId
      );
      if (propertyFolderId) {
        targetFolderId = propertyFolderId;
      }
    }

    // Upload the file
    const result = await uploadToDrive(
      connection.accessToken,
      targetFolderId,
      fileName,
      mimeType,
      content
    );

    return result;
  } catch (err) {
    console.error('backupReceiptToDrive error:', err);
    return null;
  }
}

/**
 * Get the spreadsheet URL for a user
 */
export async function getSpreadsheetUrl(userId: string): Promise<string | null> {
  const connection = await getGoogleConnection(userId, 'google_sheets');
  if (!connection) return null;

  const spreadsheetId = connection.metadata.spreadsheet_id as string | undefined;
  if (!spreadsheetId) return null;

  return `https://docs.google.com/spreadsheets/d/${spreadsheetId}`;
}

/**
 * Get connection metadata (for showing in UI)
 */
export async function getConnectionMetadata(
  userId: string,
  provider: GoogleProvider
): Promise<Record<string, unknown> | null> {
  const connection = await getGoogleConnection(userId, provider);
  if (!connection) return null;
  return connection.metadata;
}
