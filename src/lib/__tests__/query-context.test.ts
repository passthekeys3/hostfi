import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

let tables: Record<string, Record<string, unknown>[]>;
let failing: string | null;

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from(table: string) {
      let range: [number, number] = [0, 0];
      const q: Record<string, unknown> = {
        select: () => q, eq: () => q, gte: () => q, order: () => q,
        range: (a: number, b: number) => { range = [a, b + 1]; return q; },
        then: (res: (v: unknown) => unknown) => Promise.resolve(
          table === failing ? { data: null, error: { message: 'timeout' } } : { data: tables[table].slice(...range), error: null }
        ).then(res),
      };
      return q;
    },
  }),
}));

import { buildUserContext } from '../query-context';

describe('buildUserContext', () => {
  const env = { ...process.env };
  beforeEach(() => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service';
    failing = null;
    tables = {
      properties: [{ id: 'p', name: 'Beach House', property_type: 'str', city: 'Tampa', state: 'FL' }],
      expenses: Array.from({ length: 1200 }, (_, i) => ({ id: `e${i}`, property_id: 'p', category: 'cleaning', vendor: 'Maids', amount: 10, date: '2026-11-01', status: 'paid' })),
      revenue: [{ id: 'r', property_id: 'p', platform: 'airbnb', amount: 20000, check_in: null, check_out: null, date: '2026-10-05' }],
    };
  });
  afterEach(() => { process.env = { ...env }; });

  it('totals every expense, not the first page', async () => {
    const context = await buildUserContext('u');
    expect(context).toContain('1200 expenses, $12,000.00 total');
    expect(context).toContain('NET PROFIT: $8,000.00');
    expect(context).toContain('- 2026-10: $20,000.00');
    expect(context).not.toContain('NOTE:');
  });

  it('fails when data cannot be read, instead of answering from partial data', async () => {
    failing = 'expenses';
    await expect(buildUserContext('u')).rejects.toThrow('timeout');
  });
});
