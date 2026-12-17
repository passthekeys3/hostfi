import type { SupabaseClient } from '@supabase/supabase-js';
import { sendAlertEmail, type SendAlertResult } from '@/lib/alerts/send';
import { decryptPlaidToken } from '@/lib/integrations/plaid-crypto';
import { getAccounts } from '@/lib/integrations/plaid';

/** Largest threshold a host can set. Keeps typos from becoming absurd numbers. */
export const MAX_LOW_BALANCE_THRESHOLD = 1_000_000_000;

/**
 * The low-balance alert as stored inside alert_preferences.alert_types.low_balance.
 * `alerted_at` is set while a low balance has already been emailed, so the host gets
 * one email per dip instead of one a day. It clears when the balance recovers or the
 * host changes the threshold.
 */
export interface LowBalanceConfig {
  enabled: boolean;
  threshold: number;
  alerted_at: string | null;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** A positive dollar amount rounded to cents, or null when the value is not usable. */
export function normalizeThreshold(value: unknown): number | null {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isFinite(n)) return null;
  const cents = round2(n);
  if (cents <= 0 || cents > MAX_LOW_BALANCE_THRESHOLD) return null;
  return cents;
}

/** The config when the alert is switched on with a usable threshold, otherwise null. */
export function parseLowBalanceConfig(raw: unknown): LowBalanceConfig | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const value = raw as Record<string, unknown>;
  if (value.enabled !== true) return null;
  const threshold = normalizeThreshold(value.threshold);
  if (threshold === null) return null;
  return { enabled: true, threshold, alerted_at: typeof value.alerted_at === 'string' ? value.alerted_at : null };
}

export interface BalanceAccountInput {
  name: string;
  official_name?: string | null;
  type: string;
  mask: string | null;
  balances: { current: number | null; available: number | null };
}

export interface AccountBalance {
  name: string;
  mask: string | null;
  balance: number;
}

export interface BalanceSummary {
  total: number;
  accounts: AccountBalance[];
}

/**
 * Adds up the checking and savings accounts (Plaid type "depository"). Credit cards,
 * loans and investment accounts are left out: a card balance is money owed, not cash.
 * Uses the available balance (after pending charges) and falls back to the current one.
 */
export function summarizeBalances(accounts: BalanceAccountInput[]): BalanceSummary {
  const counted: AccountBalance[] = [];
  for (const account of accounts) {
    if (account.type !== 'depository') continue;
    const raw = account.balances.available ?? account.balances.current;
    if (typeof raw !== 'number' || !Number.isFinite(raw)) continue;
    counted.push({ name: account.official_name || account.name, mask: account.mask, balance: round2(raw) });
  }
  return { total: round2(counted.reduce((sum, a) => sum + a.balance, 0)), accounts: counted };
}

export type LowBalanceAction = 'alert' | 'rearm' | 'none';

/**
 * alert: below the threshold and not yet emailed for this dip.
 * rearm: back at or above the threshold after an email, so the next dip emails again.
 */
export function decideLowBalanceAction(total: number, threshold: number, alertedAt: string | null): LowBalanceAction {
  if (total < threshold) return alertedAt ? 'none' : 'alert';
  return alertedAt ? 'rearm' : 'none';
}

export interface LowBalanceSummary {
  /** Alert emails delivered. */
  sent: number;
  /** Hosts whose balance recovered, so the alert is ready to fire again. */
  rearmed: number;
  /** Hosts left alone: no linked bank, a bank we could not read, or no email recipients. */
  skipped: number;
  /** Alerts that could not be delivered; they are retried on the next run. */
  failed: number;
}

export interface LowBalanceDeps {
  getAccounts: (accessToken: string) => Promise<{ accounts: BalanceAccountInput[] }>;
  decryptToken: (stored: string) => string;
  sendEmail: (userId: string, data: Record<string, unknown>) => Promise<SendAlertResult>;
}

const defaultDeps: LowBalanceDeps = {
  getAccounts,
  decryptToken: decryptPlaidToken,
  sendEmail: (userId, data) => sendAlertEmail(userId, 'low_balance', data),
};

interface PreferenceRow {
  user_id: string;
  recipients: string[] | null;
  alert_types: Record<string, unknown> | null;
  updated_at: string | null;
}

interface PlaidItemRow {
  access_token: string;
}

/**
 * Sets or clears `alerted_at` on the host's low_balance setting, only if the row has not
 * changed since it was read. Two overlapping runs, or a host saving settings at the same
 * moment, therefore cannot both win. Returns true when this call made the change.
 */
async function writeAlertedAt(
  supabase: SupabaseClient,
  row: Pick<PreferenceRow, 'user_id' | 'alert_types' | 'updated_at'>,
  alertedAt: string | null
): Promise<boolean> {
  const current = (row.alert_types ?? {}) as Record<string, unknown>;
  const low = current.low_balance;
  if (!low || typeof low !== 'object' || Array.isArray(low)) return false;

  let query = supabase
    .from('alert_preferences')
    .update({ alert_types: { ...current, low_balance: { ...(low as object), alerted_at: alertedAt } } })
    .eq('user_id', row.user_id);
  query = row.updated_at === null ? query.is('updated_at', null) : query.eq('updated_at', row.updated_at);
  const { data, error } = await query.select('user_id');
  if (error) {
    console.error('[low-balance] Could not update alert state:', error);
    return false;
  }
  return Array.isArray(data) && data.length > 0;
}

async function readPreference(supabase: SupabaseClient, userId: string): Promise<PreferenceRow | null> {
  const { data, error } = await supabase
    .from('alert_preferences')
    .select('user_id, recipients, alert_types, updated_at')
    .eq('user_id', userId)
    .maybeSingle();
  if (error || !data) return null;
  return data as PreferenceRow;
}

/**
 * Totals the host's linked checking and savings balances. Returns null when there is
 * nothing trustworthy to compare: no linked bank, no readable deposit accounts, or any
 * bank that could not be read (a partial total would look low and cause a false alarm).
 */
async function loadBalances(supabase: SupabaseClient, userId: string, deps: LowBalanceDeps): Promise<BalanceSummary | null> {
  const { data: items, error } = await supabase
    .from('plaid_items')
    .select('access_token')
    .eq('user_id', userId)
    .eq('status', 'active');
  if (error || !items || items.length === 0) return null;

  const accounts: BalanceAccountInput[] = [];
  for (const item of items as PlaidItemRow[]) {
    try {
      const result = await deps.getAccounts(deps.decryptToken(item.access_token));
      accounts.push(...result.accounts);
    } catch (err) {
      console.error('[low-balance] Could not read balances:', err instanceof Error ? err.message : err);
      return null;
    }
  }

  const summary = summarizeBalances(accounts);
  return summary.accounts.length === 0 ? null : summary;
}

/**
 * Emails hosts whose linked checking and savings balance has dropped below the threshold
 * they chose. Runs from the daily cron with the service client, so it reads every host.
 *
 * One email per dip: the email is claimed in the database first (alerted_at is set only if
 * the row is unchanged), and a failed send releases the claim so the next run retries.
 */
export async function sendLowBalanceAlerts(
  supabase: SupabaseClient,
  today: string,
  deps: LowBalanceDeps = defaultDeps
): Promise<LowBalanceSummary> {
  const summary: LowBalanceSummary = { sent: 0, rearmed: 0, skipped: 0, failed: 0 };

  const { data, error } = await supabase
    .from('alert_preferences')
    .select('user_id, recipients, alert_types, updated_at')
    .eq('active', true);
  if (error) throw new Error(`Could not load alert settings: ${error.message}`);

  for (const row of (data ?? []) as PreferenceRow[]) {
    const config = parseLowBalanceConfig((row.alert_types ?? {}).low_balance);
    if (!config) continue;

    if (!row.recipients || row.recipients.length === 0) {
      summary.skipped++;
      continue;
    }

    let balances: BalanceSummary | null;
    try {
      balances = await loadBalances(supabase, row.user_id, deps);
    } catch (err) {
      console.error('[low-balance] Could not load balances:', err);
      balances = null;
    }
    if (!balances) {
      summary.skipped++;
      continue;
    }

    const action = decideLowBalanceAction(balances.total, config.threshold, config.alerted_at);
    if (action === 'none') continue;

    if (action === 'rearm') {
      if (await writeAlertedAt(supabase, row, null)) summary.rearmed++;
      continue;
    }

    // action === 'alert': claim the alert before sending so overlapping runs send it once.
    if (!(await writeAlertedAt(supabase, row, today))) continue;

    let delivered = false;
    try {
      const result = await deps.sendEmail(row.user_id, {
        total: balances.total,
        threshold: config.threshold,
        accounts: balances.accounts,
        asOf: today,
      });
      delivered = !result.error && result.sent && (result.successful ?? 0) > 0;
    } catch (err) {
      console.error('[low-balance] Send failed:', err);
    }

    if (delivered) {
      summary.sent++;
    } else {
      summary.failed++;
      // Release the claim so the next run retries, unless the host changed settings meanwhile.
      const fresh = await readPreference(supabase, row.user_id);
      if (fresh) await writeAlertedAt(supabase, fresh, null);
    }
  }

  return summary;
}
