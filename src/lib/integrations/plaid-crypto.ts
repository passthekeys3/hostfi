/**
 * Helper to read Plaid access tokens that may be encrypted or plaintext.
 * Supports gradual migration — old plaintext tokens and new encrypted tokens both work.
 */
import { readCredentials } from '@/lib/crypto';

/** What integration_connections.access_token holds for Plaid. The real token is only in plaid_items. */
export const PLAID_TOKEN_ELSEWHERE = 'stored_in_plaid_items';

export function decryptPlaidToken(storedToken: string): string {
  // Plaintext tokens start with 'access-' (sandbox/development) or 'access_' 
  if (storedToken.startsWith('access-') || storedToken.startsWith('access_')) {
    return storedToken;
  }

  // Try to decrypt — if it fails, assume plaintext
  try {
    const decrypted = readCredentials(storedToken);
    return decrypted?.token || storedToken;
  } catch {
    // Decryption failed — assume plaintext token
    return storedToken;
  }
}
