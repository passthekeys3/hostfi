/** Adds the expenses missing from the host's spreadsheet. Returns how many, or throws a message to show. */
export async function syncSheets(): Promise<number> {
  const res = await fetch("/api/integrations/google/sync", { method: "POST" });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error || "Could not sync your spreadsheet. Please try again.");
  return data?.added ?? 0;
}

export const syncedLabel = (added: number) =>
  added === 0 ? "Already up to date" : `${added} expense${added === 1 ? "" : "s"} added`;
