/**
 * Counts the changes this tab saves, so the shared dashboard data knows when to reload.
 *
 * Pages save through about 75 different calls, some to our own /api routes and some straight to
 * Supabase. All of them end in window.fetch, so watching it there can't miss one, where a
 * "please reload" call next to each save could.
 */
let writes = 0;
let installed = false;

/** Endpoints that change nothing the dashboard shows, although they are not GET requests. */
const NOT_DATA = /\/auth\/v1\/|\/api\/ask\b/;
const OURS = /\/api\/|\/rest\/v1\//;

export function writeCount(): number {
  return writes;
}

export function watchWrites(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;
  const original = window.fetch;
  window.fetch = async function watchedFetch(input: RequestInfo | URL, init?: RequestInit) {
    const isRequest = typeof Request !== "undefined" && input instanceof Request;
    const method = (init?.method ?? (isRequest ? input.method : "GET")).toUpperCase();
    const url = isRequest ? input.url : String(input);
    const isWrite = method !== "GET" && method !== "HEAD" && OURS.test(url) && !NOT_DATA.test(url);
    try {
      return await original.call(window, input, init);
    } finally {
      // Counted even when the call fails: it may have saved part of its work.
      if (isWrite) writes++;
    }
  };
}
