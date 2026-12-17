/**
 * Browser-side receipt storage. Files go straight to the private `receipts`
 * bucket with the signed-in user's session, so Storage row level security
 * (first folder = the user's id) decides who can read and write.
 * The client is passed in so the helpers can be tested with a stub.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  RECEIPT_BUCKET,
  RECEIPT_SIGNED_URL_SECONDS,
  buildReceiptPath,
  validateReceiptFile,
} from './receipt-files';

type Client = Pick<SupabaseClient, 'storage' | 'from'>;

/** Uploads the file and returns its object path. Throws an Error with a user-facing message. */
export async function uploadReceipt(
  supabase: Client,
  args: { userId: string; expenseId: string; file: File }
): Promise<string> {
  const check = validateReceiptFile(args.file);
  if (!check.ok) throw new Error(check.error);
  const path = buildReceiptPath({ userId: args.userId, expenseId: args.expenseId, fileName: args.file.name });
  const { error } = await supabase.storage.from(RECEIPT_BUCKET).upload(path, args.file, {
    contentType: check.mimeType,
    upsert: false,
    cacheControl: '3600',
  });
  if (error) {
    console.error('Receipt upload failed:', error);
    throw new Error('The receipt could not be uploaded. Try again.');
  }
  return path;
}

/** Deletes an object. Best effort: failures are logged, never thrown. */
export async function removeReceiptObject(supabase: Client, path: string | null | undefined): Promise<void> {
  if (!path) return;
  try {
    const { error } = await supabase.storage.from(RECEIPT_BUCKET).remove([path]);
    if (error) console.error('Could not delete receipt file:', path, error);
  } catch (error) {
    console.error('Could not delete receipt file:', path, error);
  }
}

/**
 * Uploads a receipt, saves its path on the expense, then removes the file it
 * replaces. If saving the path fails the new upload is removed again.
 */
export async function attachReceipt(
  supabase: Client,
  args: { userId: string; expenseId: string; file: File; previousPath?: string | null }
): Promise<string> {
  const path = await uploadReceipt(supabase, args);
  const { error } = await supabase.from('expenses').update({ receipt_url: path }).eq('id', args.expenseId);
  if (error) {
    console.error('Could not save the receipt on the expense:', error);
    await removeReceiptObject(supabase, path);
    throw new Error('The receipt could not be saved on the expense. Try again.');
  }
  if (args.previousPath && args.previousPath !== path) await removeReceiptObject(supabase, args.previousPath);
  return path;
}

/** Clears the expense's receipt, then deletes the file (best effort). */
export async function detachReceipt(supabase: Client, args: { expenseId: string; path: string }): Promise<void> {
  const { error } = await supabase.from('expenses').update({ receipt_url: null }).eq('id', args.expenseId);
  if (error) {
    console.error('Could not remove the receipt from the expense:', error);
    throw new Error('The receipt could not be removed. Try again.');
  }
  await removeReceiptObject(supabase, args.path);
}

/** Short-lived (60 s) link to a receipt. */
export async function getReceiptSignedUrl(supabase: Client, path: string): Promise<string> {
  const { data, error } = await supabase.storage.from(RECEIPT_BUCKET).createSignedUrl(path, RECEIPT_SIGNED_URL_SECONDS);
  if (error || !data?.signedUrl) {
    console.error('Could not create a receipt link:', error);
    throw new Error('The receipt could not be opened. Try again.');
  }
  return data.signedUrl;
}

/** Opens a receipt in a new tab. The tab is opened first so the click is not treated as a pop-up. */
export async function openReceipt(supabase: Client, path: string): Promise<void> {
  const tab = window.open('about:blank', '_blank');
  try {
    const url = await getReceiptSignedUrl(supabase, path);
    if (tab) {
      tab.opener = null;
      tab.location.href = url;
    } else {
      window.location.assign(url);
    }
  } catch (error) {
    tab?.close();
    throw error;
  }
}

/** Downloads a receipt's bytes through a signed URL (used for the CPA package). */
export async function fetchReceiptBytes(supabase: Client, path: string): Promise<Uint8Array | null> {
  const url = await getReceiptSignedUrl(supabase, path);
  const response = await fetch(url);
  if (!response.ok) return null;
  return new Uint8Array(await response.arrayBuffer());
}
