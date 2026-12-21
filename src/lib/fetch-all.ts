/** Rows read per request, and the most rows one call will read. */
const PAGE = 1000;
export const MAX_ROWS = 20_000;

type PageResult<T> = PromiseLike<{ data: T[] | null; error: { message: string } | null }>;

/**
 * Reads every row a query matches, a page at a time (the database API returns at most 1000 rows per
 * request). The query needs a stable order, ending in a unique column such as id, or rows can repeat
 * or go missing between pages. Stops at MAX_ROWS and says so, so the caller can tell the host the
 * answer may be partial.
 */
export async function fetchAll<T>(page: (from: number, to: number) => PageResult<T>): Promise<{ rows: T[]; truncated: boolean }> {
  const rows: T[] = [];
  for (let from = 0; from < MAX_ROWS; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    const batch = data ?? [];
    rows.push(...batch);
    if (batch.length < PAGE) return { rows, truncated: false };
  }
  return { rows, truncated: true };
}
