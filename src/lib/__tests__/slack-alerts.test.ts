import { describe, it, expect, vi, beforeEach } from 'vitest';

let metadata: Record<string, unknown>;
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from: () => {
      const q: Record<string, unknown> = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: { credentials: { access_token: 't' }, metadata }, error: null }) };
      return q;
    },
  }),
}));
vi.mock('@/lib/crypto', () => ({ readCredentials: (c: unknown) => c }));

import { sendSlackAlert } from '../integrations/slack-alerts';

const bills = [{ vendor: 'Water', amount: 80, property: 'Lake House', dueDate: '2026-12-20', days: 2 }];

describe('sendSlackAlert', () => {
  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://db.example.com');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test');
    vi.stubGlobal('fetch', vi.fn(async () => ({ json: async () => ({ ok: true }) })));
  });

  it('sends overdue bills when the setting the Slack window saves is on', async () => {
    metadata = { alert_channel_id: 'C1', notifications: { bill_overdue: true } };
    expect(await sendSlackAlert('u1', 'bill_overdue', { bills })).toEqual({ sent: true });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('says why nothing was sent', async () => {
    metadata = { alert_channel_id: 'C1', notifications: { bill_overdue: false } };
    expect(await sendSlackAlert('u1', 'bill_overdue', { bills })).toMatchObject({ sent: false, reason: 'Alert type disabled' });
    metadata = { alert_channel_id: 'C1', notifications: { bill_overdue: true } };
    vi.stubGlobal('fetch', vi.fn(async () => ({ json: async () => ({ ok: false, error: 'not_in_channel' }) })));
    expect(await sendSlackAlert('u1', 'bill_overdue', { bills })).toMatchObject({ sent: false, error: 'Slack send failed' });
  });
});
