/**
 * Removes every object a user owns in a storage bucket. Buckets here keep a
 * user's files under a first folder named after the user id (receipts:
 * userId/expenseId/file, W-9 forms: userId/requestId/file), so this walks
 * that folder and removes what it finds. Storage `list` is not recursive:
 * entries without an id are folders and are walked in turn.
 */
import type { SupabaseClient } from '@supabase/supabase-js';

type StorageClient = Pick<SupabaseClient, 'storage'>;

const PAGE_SIZE = 100;
const MAX_DEPTH = 4;

async function collectPaths(
  client: StorageClient,
  bucket: string,
  prefix: string,
  depth: number,
  out: string[]
): Promise<void> {
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const { data, error } = await client.storage.from(bucket).list(prefix, { limit: PAGE_SIZE, offset });
    if (error) throw new Error(`list ${bucket}/${prefix}: ${error.message}`);
    const entries = data ?? [];
    for (const entry of entries) {
      const path = `${prefix}/${entry.name}`;
      if (entry.id) {
        out.push(path);
      } else if (depth < MAX_DEPTH) {
        await collectPaths(client, bucket, path, depth + 1, out);
      }
    }
    if (entries.length < PAGE_SIZE) return;
  }
}

/** Returns how many objects were removed. Throws if listing or removal fails. */
export async function removeUserStorageFolder(
  client: StorageClient,
  bucket: string,
  userId: string
): Promise<number> {
  if (!userId || userId.includes('/') || userId.includes('..')) {
    throw new Error('Invalid user id for storage cleanup');
  }
  const paths: string[] = [];
  await collectPaths(client, bucket, userId, 1, paths);
  for (let i = 0; i < paths.length; i += PAGE_SIZE) {
    const batch = paths.slice(i, i + PAGE_SIZE);
    const { error } = await client.storage.from(bucket).remove(batch);
    if (error) throw new Error(`remove from ${bucket}: ${error.message}`);
  }
  return paths.length;
}
