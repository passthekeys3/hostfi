import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { SendAlertResult } from '../alerts/send';

const trigger = vi.fn<(userId: string, data: Record<string, unknown>) => Promise<SendAlertResult>>();
vi.mock('@/lib/alerts/trigger', () => ({
  triggerPermitExpiringAlert: (userId: string, data: Record<string, unknown>) => trigger(userId, data),
}));

import { sendPermitReminders } from '../permit-reminders';

const TODAY = '2026-06-15';
const inDays = (n: number) => new Date(Date.UTC(2026, 5, 15 + n)).toISOString().slice(0, 10);

type Row = {
  id: string; user_id: string; jurisdiction: string; permit_type: string; permit_number: string | null;
  expires_on: string | null; renewal_fee: number | string | null; renewal_url: string | null;
  last_reminder_days: number | null; properties: { name: string } | null;
};

const makeRow = (id: string, daysLeft: number | null, last: number | null = null, extra: Partial<Row> = {}): Row => ({
  id, user_id: 'user-1', jurisdiction: 'Austin', permit_type: 'STR permit', permit_number: 'A-1',
  expires_on: daysLeft === null ? null : inDays(daysLeft), renewal_fee: '150.00', renewal_url: null,
  last_reminder_days: last, properties: { name: 'Lake House' }, ...extra,
});

/** In-memory stand-in for the permits table that applies the claim filters the way Postgres would. */
function fakeSupabase(rows: Row[], opts: { claimError?: boolean } = {}) {
  const updates: Array<{ id: string; payload: Record<string, unknown> }> = [];
  const client = {
    from(table: string) {
      expect(table).toBe('property_permits');
      let op: 'select' | 'update' = 'select';
      let payload: Record<string, unknown> = {};
      const filters: Array<[string, unknown]> = [];
      let orClause: string | null = null;
      let wantRows = false;
      const run = () => {
        if (op === 'select') {
          const gte = filters.find(f => f[0] === 'gte:expires_on')?.[1] as string;
          const lte = filters.find(f => f[0] === 'lte:expires_on')?.[1] as string;
          return { data: rows.filter(r => r.expires_on && r.expires_on >= gte && r.expires_on <= lte), error: null };
        }
        if (opts.claimError && orClause) return { data: null, error: { message: 'boom' } };
        const id = filters.find(f => f[0] === 'id')?.[1];
        const lastEq = filters.find(f => f[0] === 'last_reminder_days');
        const row = rows.find(r => r.id === id);
        if (!row) return { data: [], error: null };
        if (orClause) {
          const limit = Number(/gt\.(\d+)/.exec(orClause)?.[1]);
          if (!(row.last_reminder_days === null || row.last_reminder_days > limit)) return { data: [], error: null };
        }
        if (lastEq && row.last_reminder_days !== lastEq[1]) return { data: [], error: null };
        Object.assign(row, payload);
        updates.push({ id: row.id, payload });
        return { data: wantRows ? [{ id: row.id }] : null, error: null };
      };
      const self: Record<string, unknown> = {};
      self.select = (cols?: string) => { if (op === 'update') wantRows = true; void cols; return self; };
      self.update = (p: Record<string, unknown>) => { op = 'update'; payload = p; return self; };
      self.gte = (c: string, v: unknown) => { filters.push([`gte:${c}`, v]); return self; };
      self.lte = (c: string, v: unknown) => { filters.push([`lte:${c}`, v]); return self; };
      self.eq = (c: string, v: unknown) => { filters.push([c, v]); return self; };
      self.or = (c: string) => { orClause = c; return self; };
      self.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(run()).then(res, rej);
      return self;
    },
  };
  return { client: client as unknown as SupabaseClient, updates };
}

describe('sendPermitReminders', () => {
  beforeEach(() => {
    trigger.mockReset();
    trigger.mockResolvedValue({ sent: true, recipients: 1, successful: 1 });
  });

  it('sends the due threshold once and records it', async () => {
    const rows = [makeRow('a', 30, 60)];
    const { client } = fakeSupabase(rows);
    expect(await sendPermitReminders(client, TODAY)).toEqual({ sent: 1, skipped: 0, failed: 0 });
    expect(trigger).toHaveBeenCalledTimes(1);
    expect(trigger.mock.calls[0][1]).toMatchObject({
      permitType: 'STR permit', jurisdiction: 'Austin', property: 'Lake House', daysLeft: 30, renewalFee: 150,
    });
    expect(rows[0].last_reminder_days).toBe(30);

    // A second run the same day sends nothing.
    expect(await sendPermitReminders(client, TODAY)).toEqual({ sent: 0, skipped: 0, failed: 0 });
    expect(trigger).toHaveBeenCalledTimes(1);
  });

  it('does nothing for permits outside the window, without an expiry, or already reminded', async () => {
    const rows = [makeRow('far', 90), makeRow('none', null), makeRow('done', 30, 30), makeRow('old', -10, 7)];
    const { client } = fakeSupabase(rows);
    expect(await sendPermitReminders(client, TODAY)).toEqual({ sent: 0, skipped: 0, failed: 0 });
    expect(trigger).not.toHaveBeenCalled();
  });

  it('handles several permits and thresholds in one run', async () => {
    const rows = [makeRow('a', 60), makeRow('b', 7, 30), makeRow('c', 0, 7), makeRow('d', 45, 60), makeRow('e', -1, 7)];
    const { client } = fakeSupabase(rows);
    expect((await sendPermitReminders(client, TODAY)).sent).toBe(4);
    expect(rows.map(r => r.last_reminder_days)).toEqual([60, 7, 0, 60, 0]);
  });

  it('does not send when another run already claimed the reminder', async () => {
    const rows = [makeRow('a', 7, 30)];
    const { client } = fakeSupabase(rows);
    // Simulate a concurrent run: the row is claimed between the read and our claim.
    const original = client.from.bind(client);
    let first = true;
    (client as unknown as { from: typeof client.from }).from = ((table: string) => {
      const q = original(table);
      if (first) {
        first = false;
        const then = (q as unknown as { then: (...a: unknown[]) => Promise<unknown> }).then.bind(q);
        (q as unknown as { then: unknown }).then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) =>
          then((v: unknown) => { rows[0].last_reminder_days = 7; return res(v); }, rej);
      }
      return q;
    }) as typeof client.from;
    expect(await sendPermitReminders(client, TODAY)).toEqual({ sent: 0, skipped: 0, failed: 0 });
    expect(trigger).not.toHaveBeenCalled();
  });

  it('releases the claim so a failed send is retried the next day', async () => {
    const rows = [makeRow('a', 7, 30)];
    const { client } = fakeSupabase(rows);
    trigger.mockResolvedValueOnce({ sent: true, recipients: 1, successful: 0 });
    expect(await sendPermitReminders(client, TODAY)).toEqual({ sent: 0, skipped: 0, failed: 1 });
    expect(rows[0].last_reminder_days).toBe(30);

    expect(await sendPermitReminders(client, TODAY)).toEqual({ sent: 1, skipped: 0, failed: 0 });
    expect(rows[0].last_reminder_days).toBe(7);
  });

  it('releases the claim when sending throws or reports an error', async () => {
    const rows = [makeRow('a', 7, 30), makeRow('b', 7, 30)];
    const { client } = fakeSupabase(rows);
    trigger.mockRejectedValueOnce(new Error('network'));
    trigger.mockResolvedValueOnce({ sent: false, error: 'Not configured' });
    expect(await sendPermitReminders(client, TODAY)).toEqual({ sent: 0, skipped: 0, failed: 2 });
    expect(rows.map(r => r.last_reminder_days)).toEqual([30, 30]);
  });

  it('keeps the reminder marked (and counts it skipped) when the user has alerts off', async () => {
    const rows = [makeRow('a', 7, 30)];
    const { client } = fakeSupabase(rows);
    trigger.mockResolvedValue({ sent: false, reason: 'No active preferences' });
    expect(await sendPermitReminders(client, TODAY)).toEqual({ sent: 0, skipped: 1, failed: 0 });
    expect(rows[0].last_reminder_days).toBe(7);
    expect(await sendPermitReminders(client, TODAY)).toEqual({ sent: 0, skipped: 0, failed: 0 });
  });

  it('does not send when the claim itself fails', async () => {
    const rows = [makeRow('a', 7, 30)];
    const { client } = fakeSupabase(rows, { claimError: true });
    expect(await sendPermitReminders(client, TODAY)).toEqual({ sent: 0, skipped: 0, failed: 1 });
    expect(trigger).not.toHaveBeenCalled();
  });

  it('falls back to a generic property name and accepts an array embed', async () => {
    const rows = [
      makeRow('a', 7, 30, { properties: null }),
      makeRow('b', 7, 30, { properties: [{ name: 'Cabin' }] as unknown as Row['properties'] }),
    ];
    const { client } = fakeSupabase(rows);
    await sendPermitReminders(client, TODAY);
    expect(trigger.mock.calls.map(c => c[1].property)).toEqual(['your property', 'Cabin']);
  });
});
