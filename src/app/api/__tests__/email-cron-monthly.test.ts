import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';

interface Profile {
  id: string;
  full_name: string;
  email: string | null;
  plan: string;
  email_preferences: unknown;
}

let profiles: Profile[] = [];
let sent: Array<Record<string, unknown>> = [];
let profileFilters: Array<{ column: string; value: unknown }> = [];
let pnlQueriedFor: string[] = [];

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from(table: string) {
      const self: Record<string, unknown> = {};
      let userId = '';
      const chain = () => self;
      self.select = chain;
      self.not = chain;
      self.gte = chain;
      self.lte = chain;
      self.or = chain;
      self.eq = (column: string, value: unknown) => {
        if (table === 'profiles') profileFilters.push({ column, value });
        if (column === 'user_id') { userId = String(value); if (table === 'properties') pnlQueriedFor.push(userId); }
        return self;
      };
      self.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => {
        let data: unknown[] = [];
        if (table === 'profiles') data = profiles;
        if (table === 'properties') data = [{ id: `prop-${userId}`, name: `Home of ${userId}` }];
        if (table === 'revenue') data = [{ property_id: `prop-${userId}`, amount: 500, date: '2026-11-10' }];
        return Promise.resolve({ data, error: null }).then(res, rej);
      };
      return self;
    },
  }),
}));
vi.mock('@/lib/email', () => ({
  sendEmail: async (options: Record<string, unknown>) => { sent.push(options); return true; },
}));

const get = (type: string) =>
  new NextRequest(`https://hostfi.ai/api/email/cron?type=${type}`, { headers: { authorization: 'Bearer secret' } });

describe('GET /api/email/cron?type=monthly-report', () => {
  const env = { ...process.env };
  beforeEach(() => {
    process.env.CRON_SECRET = 'secret';
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service';
    process.env.UNSUBSCRIBE_SECRET = 'unsub-secret';
    sent = [];
    profileFilters = [];
    pnlQueriedFor = [];
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-01T13:00:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
    process.env = { ...env };
  });

  it('emails only opted-in users on a plan with Reports, and skips everyone else', async () => {
    profiles = [
      { id: 'on-pro', full_name: 'On Pro', email: 'a@example.com', plan: 'pro', email_preferences: { email_monthly_pnl: true } },
      { id: 'off', full_name: 'Off', email: 'b@example.com', plan: 'pro', email_preferences: { email_monthly_pnl: false } },
      { id: 'default-prefs', full_name: 'Default', email: 'c@example.com', plan: 'pro', email_preferences: { email_weekly_digest: true, email_monthly_report: true } },
      { id: 'null-prefs', full_name: 'Null', email: 'd@example.com', plan: 'pro', email_preferences: null },
      { id: 'unsubscribed', full_name: 'Unsub', email: 'e@example.com', plan: 'pro', email_preferences: { email_monthly_pnl: false, email_tips: false } },
      { id: 'on-free', full_name: 'Free', email: 'f@example.com', plan: 'free', email_preferences: { email_monthly_pnl: true } },
      { id: 'on-no-email', full_name: 'Nomail', email: null, plan: 'pro', email_preferences: { email_monthly_pnl: true } },
    ];
    const { GET } = await import('../email/cron/route');
    const res = await GET(get('monthly-report'));
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(sent.map(s => s.to)).toEqual(['a@example.com']);
    expect(json).toMatchObject({ success: true, sent: 1, skipped: 6 });
    expect(pnlQueriedFor).toEqual(['on-pro']);
    // The query itself also narrows to opted-in rows.
    expect(profileFilters).toContainEqual({ column: 'email_preferences->>email_monthly_pnl', value: 'true' });
  });

  it("sends last month's P&L with a CSV and the unsubscribe headers", async () => {
    profiles = [{ id: 'on-pro', full_name: 'On Pro', email: 'a@example.com', plan: 'pro', email_preferences: { email_monthly_pnl: true } }];
    const { GET } = await import('../email/cron/route');
    await GET(get('monthly-report'));

    const email = sent[0];
    expect(email.subject).toBe('November 2026 P&L: $500.00 profit');
    expect(email.tag).toBe('monthly-pnl');
    const headers = email.headers as Array<{ Name: string }>;
    expect(headers.map(h => h.Name)).toEqual(['List-Unsubscribe', 'List-Unsubscribe-Post']);
    expect(email.html as string).toContain('/unsubscribe?u=on-pro&t=');
    const [attachment] = email.attachments as Array<{ name: string }>;
    expect(attachment.name).toBe('hostfi-pnl-2026-11.csv');
  });
});
