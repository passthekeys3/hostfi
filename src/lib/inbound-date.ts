/**
 * Postmark passes the raw Date header, which may carry a trailing comment such
 * as "(PST)" that Postgres rejects. Normalize to ISO, falling back to now.
 */
export function normalizeReceivedAt(dateHeader: string | null | undefined, now: Date = new Date()): string {
  if (dateHeader) {
    const cleaned = dateHeader.replace(/\([^)]*\)/g, ' ').trim();
    const parsed = new Date(cleaned);
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString();
  }
  return now.toISOString();
}
