/**
 * Decide which connected hosts a PMS webhook may act on.
 *
 * PMS webhooks arrive on one shared URL, so the account in the payload has to be
 * matched to a connection. When nothing matches, the event must never be applied to
 * every host. It may only reach connections with no account id on file, and only for
 * records that host already tracks (`matched: false`): events that disconnect an
 * account or create a property need an exact match.
 */
export interface WebhookTargets<T> {
  connections: T[];
  /** true when the payload's account was matched to these connections. */
  matched: boolean;
}

export function resolveWebhookTargets<T>(
  connections: T[],
  accountId: string | number | null | undefined,
  getAccountId: (connection: T) => unknown
): WebhookTargets<T> {
  const idOf = (c: T) => {
    const id = getAccountId(c);
    return id === null || id === undefined || id === '' ? null : String(id);
  };
  if (accountId !== null && accountId !== undefined && accountId !== '') {
    const matches = connections.filter(c => idOf(c) === String(accountId));
    if (matches.length > 0) return { connections: matches, matched: true };
  }
  return { connections: connections.filter(c => idOf(c) === null), matched: false };
}
