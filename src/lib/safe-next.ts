/**
 * A "where to go after sign-in" value from a URL. Only a path on this site is allowed: it must start
 * with a single "/", with no scheme, host, backslash or control character, so it can't send someone
 * to another site. Anything else becomes the fallback.
 */
export function safeNextPath(raw: string | null | undefined, fallback = '/dashboard'): string {
  if (!raw || typeof raw !== 'string') return fallback;
  if (raw.length > 2000) return fallback;
  if (!raw.startsWith('/') || raw.startsWith('//')) return fallback;
  if (/[\\\u0000-\u001f\u007f]/.test(raw)) return fallback;
  return raw;
}

/** The login page address that returns to `path` after sign-in. */
export function loginUrlFor(path: string): string {
  return `/login?next=${encodeURIComponent(safeNextPath(path))}`;
}
