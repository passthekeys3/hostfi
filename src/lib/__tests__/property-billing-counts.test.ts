import { describe, it, expect, vi } from 'vitest';

vi.mock('@/lib/stripe', () => ({ stripe: null }));

import type { SupabaseClient } from '@supabase/supabase-js';
import { countBilledProperties, countProperties, getUserAllowance } from '../property-billing';

/** Every query resolves to `result`. */
function db(result: unknown): SupabaseClient {
  const q: Record<string, unknown> = {};
  for (const m of ['select', 'eq', 'or']) q[m] = () => q;
  q.single = async () => result;
  q.then = (res: (v: unknown) => unknown) => Promise.resolve(result).then(res);
  return { from: () => q } as unknown as SupabaseClient;
}

describe('billing reads', () => {
  const failed = db({ data: null, count: null, error: { message: 'timeout', code: '57014' } });

  it('never reads a failed count as zero properties', async () => {
    await expect(countBilledProperties(failed, 'u')).rejects.toThrow('timeout');
    await expect(countProperties(failed, 'u')).rejects.toThrow('timeout');
    expect(await countBilledProperties(db({ count: 0, error: null }), 'u')).toBe(0);
  });

  it('never reads a failed plan lookup as the free plan', async () => {
    await expect(getUserAllowance(failed, 'u')).rejects.toThrow('timeout');
    const missing = db({ data: null, error: { message: 'no rows', code: 'PGRST116' } });
    expect((await getUserAllowance(missing, 'u')).plan).toBe('free');
  });
});
