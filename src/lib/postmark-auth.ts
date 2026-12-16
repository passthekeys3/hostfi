import { timingSafeEqual } from 'crypto';

// Postmark's known inbound processing IPs
// https://postmarkapp.com/support/article/800-ips-for-firewalls
const POSTMARK_IPS = new Set([
  '3.134.147.250', '50.31.156.6', '50.31.156.77', '18.217.206.57',
]);

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

/**
 * Verify an inbound Postmark webhook request.
 * Postmark can only send HTTP Basic auth (credentials in the webhook URL), so we accept
 * Basic with password === secret (any username). Legacy Bearer is still accepted.
 * Wrong credentials are always rejected. A request with no credentials is accepted
 * only from Postmark's IPs (transition until the webhook URL carries credentials).
 */
export function verifyPostmarkRequest(
  headers: { authorization: string | null; ip: string },
  env: { secret?: string; nodeEnv?: string }
): boolean {
  if (env.nodeEnv !== 'production') return true;

  const secret = env.secret;
  if (secret) {
    const auth = headers.authorization;
    if (!auth) {
      // Transition: until the Postmark webhook URL carries credentials, accept
      // Postmark's own IPs. Wrong credentials are never accepted.
      const fromPostmark = POSTMARK_IPS.has(headers.ip);
      if (fromPostmark) {
        console.warn('[Postmark inbound] No credentials on request; add them to the Postmark webhook URL (https://postmark:<secret>@<domain>/api/email/inbound)');
      }
      return fromPostmark;
    }
    if (auth.startsWith('Basic ')) {
      let decoded = '';
      try {
        decoded = Buffer.from(auth.slice(6).trim(), 'base64').toString('utf8');
      } catch {
        return false;
      }
      const idx = decoded.indexOf(':');
      if (idx === -1) return false;
      return safeEqual(decoded.slice(idx + 1), secret);
    }
    if (auth.startsWith('Bearer ')) {
      return safeEqual(auth.slice(7).trim(), secret);
    }
    return false;
  }

  console.warn('[Postmark inbound] POSTMARK_WEBHOOK_SECRET is not set — falling back to IP allowlist only');
  return POSTMARK_IPS.has(headers.ip);
}
