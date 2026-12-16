import { createHmac, timingSafeEqual } from 'crypto';

function getKey(): string | undefined {
  return process.env.UNSUBSCRIBE_SECRET || process.env.CREDENTIALS_ENCRYPTION_KEY || undefined;
}

function sign(userId: string, key: string): string {
  return createHmac('sha256', key).update(`unsub:v1:${userId}`).digest('base64url');
}

function appUrl(): string {
  return process.env.NEXT_PUBLIC_APP_URL || 'https://hostfi.ai';
}

/** Signed token proving a link was issued by us for this user. Throws if no signing key is configured. */
export function unsubscribeToken(userId: string): string {
  const key = getKey();
  if (!key) {
    throw new Error('UNSUBSCRIBE_SECRET or CREDENTIALS_ENCRYPTION_KEY must be set to sign unsubscribe links');
  }
  return sign(userId, key);
}

/** Never throws; false on malformed input or missing key. */
export function verifyUnsubscribeToken(userId: string, token: string): boolean {
  try {
    const key = getKey();
    if (!key || typeof userId !== 'string' || typeof token !== 'string' || !userId || !token) return false;
    const expected = Buffer.from(sign(userId, key));
    const actual = Buffer.from(token);
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

export function unsubscribePageUrl(userId: string): string {
  return `${appUrl()}/unsubscribe?u=${encodeURIComponent(userId)}&t=${unsubscribeToken(userId)}`;
}

export function unsubscribeApiUrl(userId: string): string {
  return `${appUrl()}/api/email/unsubscribe?u=${encodeURIComponent(userId)}&t=${unsubscribeToken(userId)}`;
}

let warned = false;

/**
 * Build unsubscribe link + RFC 8058 headers for a user. Returns {} (and logs once)
 * if the signing key is missing so a send never fails because of it.
 */
export function unsubscribeLinks(userId: string): {
  unsubscribeUrl?: string;
  headers?: { Name: string; Value: string }[];
} {
  try {
    return {
      unsubscribeUrl: unsubscribePageUrl(userId),
      headers: [
        { Name: 'List-Unsubscribe', Value: `<${unsubscribeApiUrl(userId)}>` },
        { Name: 'List-Unsubscribe-Post', Value: 'List-Unsubscribe=One-Click' },
      ],
    };
  } catch (err) {
    if (!warned) {
      warned = true;
      console.error('[unsubscribe] Could not sign unsubscribe links; sending without them:', err);
    }
    return {};
  }
}
