import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { SendAlertResult } from '../alerts/send';

// low-balance.ts imports the real email sender, Plaid client and token decryption; the tests inject their own.
vi.mock('@/lib/alerts/send', () => ({ sendAlertEmail: vi.fn() }));
vi.mock('@/lib/integrations/plaid', () => ({ getAccounts: vi.fn() }));
vi.mock('@/lib/integrations/plaid-crypto', () => ({ decryptPlaidToken: (t: string) => t }));

import {
  decideLowBalanceAction,
  normalizeThreshold,
  parseLowBalanceConfig,
  sendLowBalanceAlerts,
  summarizeBalances,
  type BalanceAccountInput,
  type LowBalanceDeps,
} from '../low-balance';

const account = (
  name: string,
  type: string,
  available: number | null,
  current: number | null = available,
  mask: string | null = '1234'
): BalanceAccountInput => ({ name, type, mask, balances: { available, current } });

describe('normalizeThreshold', () => {
  it('accepts positive amounts, rounds to cents, and reads numeric strings', () => {
    expect(normalizeThreshold(1500)).toBe(1500);
    expect(normalizeThreshold('1250.505')).toBe(1250.51);
    expect(normalizeThreshold(0.004)).toBeNull(); // rounds to zero
  });
  it('rejects zero, negatives, non-numbers and absurd values', () => {
    for (const bad of [0, -5, NaN, Infinity, '', '  ', 'abc', null, undefined, {}, 2_000_000_000]) {
      expect(normalizeThreshold(bad)).toBeNull();
    }
  });
});

describe('parseLowBalanceConfig', () => {
  it('returns the config only when switched on with a usable threshold', () => {
    expect(parseLowBalanceConfig({ enabled: true, threshold: 500, alerted_at: '2026-12-01' })).toEqual({
      enabled: true, threshold: 500, alerted_at: '2026-12-01',
    });
    expect(parseLowBalanceConfig({ enabled: true, threshold: 500 })?.alerted_at).toBeNull();
    expect(parseLowBalanceConfig({ enabled: false, threshold: 500 })).toBeNull();
    expect(parseLowBalanceConfig({ enabled: true })).toBeNull();
    expect(parseLowBalanceConfig({ enabled: true, threshold: 0 })).toBeNull();
    expect(parseLowBalanceConfig(true)).toBeNull();
    expect(parseLowBalanceConfig(undefined)).toBeNull();
    expect(parseLowBalanceConfig([])).toBeNull();
  });
});

describe('summarizeBalances', () => {
  it('totals checking and savings only, using available then current balance', () => {
    const result = summarizeBalances([
      account('Checking', 'depository', 1200.5, 1300),
      account('Savings', 'depository', null, 800),
      account('Visa', 'credit', 450, 450),
      account('Mortgage', 'loan', 250000, 250000),
      account('Broken', 'depository', null, null),
    ]);
    expect(result.total).toBe(2000.5);
    expect(result.accounts.map(a => a.name)).toEqual(['Checking', 'Savings']);
  });
  it('prefers the official account name and keeps overdrawn balances negative', () => {
    const named = { ...account('chk', 'depository', -40), official_name: 'Total Checking' };
    expect(summarizeBalances([named])).toEqual({ total: -40, accounts: [{ name: 'Total Checking', mask: '1234', balance: -40 }] });
  });
  it('is empty when there are no deposit accounts', () => {
    expect(summarizeBalances([account('Visa', 'credit', 10)])).toEqual({ total: 0, accounts: [] });
  });
});

describe('decideLowBalanceAction', () => {
  it('alerts once per dip and rearms on recovery', () => {
    expect(decideLowBalanceAction(400, 500, null)).toBe('alert');
    expect(decideLowBalanceAction(400, 500, '2026-12-01')).toBe('none');
    expect(decideLowBalanceAction(500, 500, '2026-12-01')).toBe('rearm'); // exactly at the threshold is not low
    expect(decideLowBalanceAction(900, 500, '2026-12-01')).toBe('rearm');
    expect(decideLowBalanceAction(900, 500, null)).toBe('none');
  });
});

// ──────────────────────────────────────────────
// sendLowBalanceAlerts, against an in-memory stand-in for the two tables it touches
// ──────────────────────────────────────────────

type Pref = {
  user_id: string;
  recipients: string[];
  alert_types: Record<string, unknown>;
  updated_at: string | null;
  active: boolean;
};
type Item = { user_id: string; access_token: string; status: string };

function fakeSupabase(prefs: Pref[], items: Item[]) {
  let version = 100;
  const client = {
    from(table: string) {
      let op: 'select' | 'update' = 'select';
      let payload: Record<string, unknown> = {};
      const filters: Array<['eq' | 'is', string, unknown]> = [];
      let single = false;
      const matches = (row: Record<string, unknown>) =>
        filters.every(([kind, col, value]) => (kind === 'eq' ? row[col] === value : row[col] === value));
      const run = () => {
        if (table === 'plaid_items') return { data: items.filter(matches), error: null };
        expect(table).toBe('alert_preferences');
        const hits = prefs.filter(matches);
        // Reads return copies, as a database would, so a later change to the stored row is not seen by an earlier read.
        const copies = hits.map(h => ({ ...h }));
        if (op === 'select') return { data: single ? (copies[0] ?? null) : copies, error: null };
        for (const row of hits) {
          Object.assign(row, payload);
          row.updated_at = `v${++version}`; // the table's updated_at trigger
        }
        return { data: hits.map(h => ({ user_id: h.user_id })), error: null };
      };
      const self: Record<string, unknown> = {};
      self.select = () => self;
      self.update = (p: Record<string, unknown>) => { op = 'update'; payload = p; return self; };
      self.eq = (c: string, v: unknown) => { filters.push(['eq', c, v]); return self; };
      self.is = (c: string, v: unknown) => { filters.push(['is', c, v]); return self; };
      self.maybeSingle = () => { single = true; return self; };
      self.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(run()).then(res, rej);
      return self;
    },
  };
  return client as unknown as SupabaseClient;
}

const TODAY = '2026-12-17';

const pref = (userId: string, low: Record<string, unknown> | undefined, extra: Partial<Pref> = {}): Pref => ({
  user_id: userId,
  recipients: ['host@example.com'],
  alert_types: low ? { anomaly: { enabled: true }, low_balance: low } : { anomaly: { enabled: true } },
  updated_at: 'v1',
  active: true,
  ...extra,
});

const bank = (userId: string, token: string, status = 'active'): Item => ({ user_id: userId, access_token: token, status });

describe('sendLowBalanceAlerts', () => {
  let balances: Record<string, BalanceAccountInput[] | Error>;
  const sendEmail = vi.fn<(userId: string, data: Record<string, unknown>) => Promise<SendAlertResult>>();
  const deps: LowBalanceDeps = {
    getAccounts: async token => {
      const value = balances[token];
      if (!value) throw new Error('no such token');
      if (value instanceof Error) throw value;
      return { accounts: value };
    },
    decryptToken: token => token,
    sendEmail: (userId, data) => sendEmail(userId, data),
  };

  beforeEach(() => {
    balances = {};
    sendEmail.mockReset();
    sendEmail.mockResolvedValue({ sent: true, recipients: 1, successful: 1 });
  });

  it('emails once when the total drops below the threshold, then stays quiet', async () => {
    const prefs = [pref('u1', { enabled: true, threshold: 1000, alerted_at: null })];
    const db = fakeSupabase(prefs, [bank('u1', 't1')]);
    balances.t1 = [account('Checking', 'depository', 600), account('Savings', 'depository', 150), account('Visa', 'credit', 9000)];

    expect(await sendLowBalanceAlerts(db, TODAY, deps)).toEqual({ sent: 1, rearmed: 0, skipped: 0, failed: 0 });
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(sendEmail.mock.calls[0][1]).toMatchObject({
      total: 750,
      threshold: 1000,
      asOf: TODAY,
      accounts: [{ name: 'Checking', balance: 600 }, { name: 'Savings', balance: 150 }],
    });
    expect((prefs[0].alert_types.low_balance as { alerted_at: string }).alerted_at).toBe(TODAY);
    // The rest of the host's settings are untouched.
    expect(prefs[0].alert_types.anomaly).toEqual({ enabled: true });

    // Still low the next day: no second email.
    expect(await sendLowBalanceAlerts(db, '2026-12-18', deps)).toEqual({ sent: 0, rearmed: 0, skipped: 0, failed: 0 });
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });

  it('rearms after the balance recovers, so the next dip emails again', async () => {
    const prefs = [pref('u1', { enabled: true, threshold: 1000, alerted_at: '2026-12-10' })];
    const db = fakeSupabase(prefs, [bank('u1', 't1')]);

    balances.t1 = [account('Checking', 'depository', 2500)];
    expect(await sendLowBalanceAlerts(db, TODAY, deps)).toEqual({ sent: 0, rearmed: 1, skipped: 0, failed: 0 });
    expect((prefs[0].alert_types.low_balance as { alerted_at: string | null }).alerted_at).toBeNull();

    balances.t1 = [account('Checking', 'depository', 300)];
    expect((await sendLowBalanceAlerts(db, '2026-12-20', deps)).sent).toBe(1);
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });

  it('sends nothing when the balance is at or above the threshold', async () => {
    const prefs = [pref('u1', { enabled: true, threshold: 1000, alerted_at: null })];
    balances.t1 = [account('Checking', 'depository', 1000)];
    const db = fakeSupabase(prefs, [bank('u1', 't1')]);
    expect(await sendLowBalanceAlerts(db, TODAY, deps)).toEqual({ sent: 0, rearmed: 0, skipped: 0, failed: 0 });
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('ignores hosts with the alert off, no threshold, inactive settings, or no recipients', async () => {
    const prefs = [
      pref('off', { enabled: false, threshold: 1000, alerted_at: null }),
      pref('none', undefined),
      pref('nothreshold', { enabled: true }),
      pref('inactive', { enabled: true, threshold: 1000, alerted_at: null }, { active: false }),
      pref('norecipients', { enabled: true, threshold: 1000, alerted_at: null }, { recipients: [] }),
    ];
    balances.t = [account('Checking', 'depository', 5)];
    const items = ['off', 'none', 'nothreshold', 'inactive', 'norecipients'].map(id => bank(id, 't'));
    const result = await sendLowBalanceAlerts(fakeSupabase(prefs, items), TODAY, deps);
    expect(result).toEqual({ sent: 0, rearmed: 0, skipped: 1, failed: 0 }); // only "norecipients" is counted
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('skips a host with no linked bank, or only disconnected ones', async () => {
    const prefs = [pref('u1', { enabled: true, threshold: 1000, alerted_at: null }), pref('u2', { enabled: true, threshold: 1000, alerted_at: null })];
    balances.t2 = [account('Checking', 'depository', 5)];
    const db = fakeSupabase(prefs, [bank('u2', 't2', 'disconnected')]);
    expect(await sendLowBalanceAlerts(db, TODAY, deps)).toEqual({ sent: 0, rearmed: 0, skipped: 2, failed: 0 });
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('does not alert on a partial total when one of two banks cannot be read', async () => {
    const prefs = [pref('u1', { enabled: true, threshold: 1000, alerted_at: null })];
    balances.good = [account('Checking', 'depository', 100)];
    balances.bad = new Error('ITEM_LOGIN_REQUIRED');
    const db = fakeSupabase(prefs, [bank('u1', 'good'), bank('u1', 'bad')]);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await sendLowBalanceAlerts(db, TODAY, deps)).toEqual({ sent: 0, rearmed: 0, skipped: 1, failed: 0 });
    errors.mockRestore();
    expect(sendEmail).not.toHaveBeenCalled();
    expect((prefs[0].alert_types.low_balance as { alerted_at: string | null }).alerted_at).toBeNull();
  });

  it('adds up balances across several banks', async () => {
    const prefs = [pref('u1', { enabled: true, threshold: 1000, alerted_at: null })];
    balances.a = [account('Checking', 'depository', 600)];
    balances.b = [account('Savings', 'depository', 500)];
    const db = fakeSupabase(prefs, [bank('u1', 'a'), bank('u1', 'b')]);
    expect((await sendLowBalanceAlerts(db, TODAY, deps)).sent).toBe(0); // 1,100 is not low
    balances.b = [account('Savings', 'depository', 100)];
    expect((await sendLowBalanceAlerts(db, TODAY, deps)).sent).toBe(1); // 700 is
    expect(sendEmail.mock.calls[0][1]).toMatchObject({ total: 700 });
  });

  it('releases the claim when delivery fails so the next run retries', async () => {
    const prefs = [pref('u1', { enabled: true, threshold: 1000, alerted_at: null })];
    balances.t1 = [account('Checking', 'depository', 100)];
    const db = fakeSupabase(prefs, [bank('u1', 't1')]);

    sendEmail.mockResolvedValueOnce({ sent: true, recipients: 1, successful: 0 });
    expect(await sendLowBalanceAlerts(db, TODAY, deps)).toEqual({ sent: 0, rearmed: 0, skipped: 0, failed: 1 });
    expect((prefs[0].alert_types.low_balance as { alerted_at: string | null }).alerted_at).toBeNull();

    expect((await sendLowBalanceAlerts(db, '2026-12-18', deps)).sent).toBe(1);
    expect(sendEmail).toHaveBeenCalledTimes(2);
  });

  it('treats a thrown send as a failed delivery', async () => {
    const prefs = [pref('u1', { enabled: true, threshold: 1000, alerted_at: null })];
    balances.t1 = [account('Checking', 'depository', 100)];
    sendEmail.mockRejectedValueOnce(new Error('postmark down'));
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await sendLowBalanceAlerts(fakeSupabase(prefs, [bank('u1', 't1')]), TODAY, deps)).toEqual({ sent: 0, rearmed: 0, skipped: 0, failed: 1 });
    errors.mockRestore();
    expect((prefs[0].alert_types.low_balance as { alerted_at: string | null }).alerted_at).toBeNull();
  });

  it('does not send when the host saved new settings during the run', async () => {
    const prefs = [pref('u1', { enabled: true, threshold: 1000, alerted_at: null })];
    const db = fakeSupabase(prefs, [bank('u1', 't1')]);
    // The host saves settings while balances are being fetched, which changes the row's updated_at.
    const racing: LowBalanceDeps = {
      ...deps,
      getAccounts: async () => {
        prefs[0].updated_at = 'saved-by-host';
        return { accounts: [account('Checking', 'depository', 100)] };
      },
    };
    expect(await sendLowBalanceAlerts(db, TODAY, racing)).toEqual({ sent: 0, rearmed: 0, skipped: 0, failed: 0 });
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('handles each host on their own', async () => {
    const prefs = [
      pref('low', { enabled: true, threshold: 1000, alerted_at: null }),
      pref('fine', { enabled: true, threshold: 1000, alerted_at: null }),
      pref('recovered', { enabled: true, threshold: 1000, alerted_at: '2026-12-01' }),
    ];
    balances.l = [account('Checking', 'depository', 10)];
    balances.f = [account('Checking', 'depository', 5000)];
    balances.r = [account('Checking', 'depository', 5000)];
    const db = fakeSupabase(prefs, [bank('low', 'l'), bank('fine', 'f'), bank('recovered', 'r')]);
    expect(await sendLowBalanceAlerts(db, TODAY, deps)).toEqual({ sent: 1, rearmed: 1, skipped: 0, failed: 0 });
    expect(sendEmail.mock.calls.map(c => c[0])).toEqual(['low']);
  });
});
