import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';

let profiles: { id: string; email: string | null; created_at: string; email_preferences: unknown }[] = [];
let mailWorks = true;
const sent: string[] = [];

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from(table: string) {
      let rows = table === 'profiles' ? profiles : [];
      const q: Record<string, unknown> = {
        select: () => q, eq: () => q, order: () => q, range: () => q,
        gte: (_: string, v: string) => { rows = rows.filter(r => r.created_at >= v); return q; },
        lt: (_: string, v: string) => { rows = rows.filter(r => r.created_at < v); return q; },
        then: (res: (v: unknown) => unknown) => Promise.resolve({ data: rows, count: 1, error: null }).then(res),
      };
      return q;
    },
  }),
}));
vi.mock('@/lib/email', () => ({
  sendEmail: async (o: { to: string }) => { if (mailWorks) sent.push(o.to); return mailWorks; },
}));

const run = async (type: string) => {
  const { GET } = await import('../email/cron/route');
  const res = await GET(new NextRequest(`https://hostfi.ai/api/email/cron?type=${type}`, { headers: { authorization: 'Bearer secret' } }));
  return res.json();
};

describe('onboarding emails', () => {
  const env = { ...process.env };
  beforeEach(() => {
    Object.assign(process.env, {
      CRON_SECRET: 'secret', NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'service', UNSUBSCRIBE_SECRET: 'unsub',
    });
    sent.length = 0;
    mailWorks = true;
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-21T15:00:00Z'));
    const at = (id: string, created_at: string, email_preferences: unknown = null) => ({ id, email: `${id}@example.com`, created_at, email_preferences });
    profiles = [
      at('four', '2026-12-17T23:59:59.900Z'),
      at('three', '2026-12-18T00:00:00.000Z'),
      at('two', '2026-12-19T23:59:59.900Z'),
      at('opted-out', '2026-12-19T12:00:00.000Z', { email_tips: false }),
      at('one', '2026-12-20T00:00:00.000Z'),
    ];
  });
  afterEach(() => { vi.useRealTimers(); process.env = { ...env }; });

  it('sends tips two days after sign-up and the check-in three days after', async () => {
    expect(await run('tips')).toMatchObject({ sent: 1, skipped: 1 });
    expect(await run('check-in')).toMatchObject({ sent: 1, skipped: 0 });
    expect(sent).toEqual(['two@example.com', 'three@example.com']);
  });

  it('does not count an email that failed to send', async () => {
    mailWorks = false;
    expect(await run('tips')).toMatchObject({ sent: 0, skipped: 2 });
  });
});
