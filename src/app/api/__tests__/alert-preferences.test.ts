import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('@/lib/auth', () => ({ authenticateRequest: async () => ({ authenticated: true, userId: 'user-1' }) }));

// The low-balance module pulls in the email sender and Plaid client; only normalizeThreshold is used here.
vi.mock('@/lib/alerts/send', () => ({ sendAlertEmail: vi.fn() }));
vi.mock('@/lib/integrations/plaid', () => ({ getAccounts: vi.fn() }));
vi.mock('@/lib/integrations/plaid-crypto', () => ({ decryptPlaidToken: (t: string) => t }));

let existing: Record<string, unknown> | null = null;
let upserted: Record<string, unknown> | null = null;
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from: () => {
      const self: Record<string, unknown> = {};
      self.select = () => self;
      self.eq = () => self;
      self.maybeSingle = async () => ({ data: existing ? { alert_types: existing } : null, error: null });
      self.upsert = (row: Record<string, unknown>) => {
        upserted = row;
        return { select: () => ({ single: async () => ({ data: row, error: null }) }) };
      };
      return self;
    },
  }),
}));

import { POST } from '../alerts/preferences/route';

const post = (body: unknown) =>
  POST(new NextRequest('https://hostfi.ai/api/alerts/preferences', { method: 'POST', body: JSON.stringify(body) }));

const saved = () => (upserted as { alert_types: Record<string, unknown> }).alert_types;

describe('POST /api/alerts/preferences', () => {
  beforeEach(() => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';
    existing = null;
    upserted = null;
  });

  it('keeps the settings the screen sends instead of turning them into true', async () => {
    const res = await post({
      recipients: ['host@example.com'],
      alert_types: {
        anomaly: { enabled: true, frequency: 'daily', junk: 'dropped' },
        bill_due: { enabled: true, frequency: '3_days_before' },
        bill_overdue: { enabled: false, frequency: 'immediately' },
        monthly_report: { enabled: false, day: '1', time: '09:00' },
        unknown_type: { enabled: true },
      },
    });
    expect(res.status).toBe(200);
    expect(saved()).toEqual({
      anomaly: { enabled: true, frequency: 'daily' },
      bill_due: { enabled: true, frequency: '3_days_before' },
      bill_overdue: { enabled: false, frequency: 'immediately' },
      monthly_report: { enabled: false, day: '1', time: '09:00' },
    });
  });

  it('still accepts plain booleans from older clients', async () => {
    await post({ recipients: ['host@example.com'], alert_types: { anomaly: true, weekly_digest: false } });
    expect(saved()).toEqual({ anomaly: true, weekly_digest: false });
  });

  it('saves a low-balance threshold and never trusts a client-sent alerted_at', async () => {
    const res = await post({
      recipients: ['host@example.com'],
      alert_types: { low_balance: { enabled: true, threshold: 1500, alerted_at: '2026-12-01' } },
    });
    expect(res.status).toBe(200);
    expect(saved().low_balance).toEqual({ enabled: true, threshold: 1500, alerted_at: null });
  });

  it('keeps alerted_at while the same alert level stays on, and clears it when the level changes', async () => {
    existing = { low_balance: { enabled: true, threshold: 1500, alerted_at: '2026-12-10' } };
    await post({ recipients: ['host@example.com'], alert_types: { low_balance: { enabled: true, threshold: 1500 } } });
    expect(saved().low_balance).toEqual({ enabled: true, threshold: 1500, alerted_at: '2026-12-10' });

    await post({ recipients: ['host@example.com'], alert_types: { low_balance: { enabled: true, threshold: 2000 } } });
    expect(saved().low_balance).toEqual({ enabled: true, threshold: 2000, alerted_at: null });

    await post({ recipients: ['host@example.com'], alert_types: { low_balance: { enabled: false, threshold: 1500 } } });
    expect(saved().low_balance).toEqual({ enabled: false, threshold: 1500, alerted_at: null });
  });

  it('rejects an enabled low-balance alert without a usable amount', async () => {
    for (const threshold of [undefined, 0, -10, 'abc', null]) {
      const res = await post({ recipients: ['host@example.com'], alert_types: { low_balance: { enabled: true, threshold } } });
      expect(res.status).toBe(400);
    }
    expect(upserted).toBeNull();
  });

  it('accepts a switched-off low-balance alert with no amount', async () => {
    const res = await post({ recipients: ['host@example.com'], alert_types: { low_balance: { enabled: false } } });
    expect(res.status).toBe(200);
    expect(saved().low_balance).toEqual({ enabled: false, alerted_at: null });
  });
});
