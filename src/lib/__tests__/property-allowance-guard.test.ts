import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/stripe', () => ({ stripe: null }));

import { PROPERTY_LIMITS } from '../feature-gates';
import { MAX_PROPERTIES_CEILING } from '../extra-properties';
import { insertPropertyWithBilling, isPropertyLimitError } from '../property-billing';

const SQL = readFileSync(
  join(__dirname, '../../../supabase/migrations/20261230_property_allowance_guard.sql'),
  'utf8'
);

describe('property allowance trigger', () => {
  it('uses the same included counts and ceiling as the app', () => {
    expect(SQL).toMatch(new RegExp(`when 'pro' then ${PROPERTY_LIMITS.pro}\\b`));
    expect(SQL).toMatch(new RegExp(`when 'business' then ${PROPERTY_LIMITS.business}\\b`));
    expect(SQL).toMatch(new RegExp(`else ${PROPERTY_LIMITS.free}\\b`));
    expect(SQL).toMatch(new RegExp(`greatest\\(v_max, ${MAX_PROPERTIES_CEILING}\\)`));
    expect(SQL).toContain("v_status in ('active', 'trialing', 'past_due')");
  });

  it('raises an error the app recognizes', () => {
    expect(SQL).toContain("raise exception 'hostfi_property_limit:");
    expect(isPropertyLimitError({ message: 'hostfi_property_limit: this plan allows 3 properties' })).toBe(true);
    expect(isPropertyLimitError({ message: 'duplicate key value' })).toBe(false);
    expect(isPropertyLimitError(null)).toBe(false);
  });
});

function fakeDb(insertError: { message: string } | null) {
  return {
    from(table: string) {
      const chain: Record<string, unknown> = {
        select: () => chain,
        eq: () => chain,
        insert: () => chain,
        single: () =>
          Promise.resolve(
            table === 'profiles'
              ? { data: { plan: 'free', stripe_subscription_id: null, subscription_status: null }, error: null }
              : insertError
                ? { data: null, error: insertError }
                : { data: { id: 'p1' }, error: null }
          ),
        then: (res: (v: unknown) => unknown) => Promise.resolve({ count: 2, error: null }).then(res),
      };
      return chain;
    },
  };
}

describe('insertPropertyWithBilling', () => {
  it('reports the database limit refusal as a limit, not an error', async () => {
    const db = fakeDb({ message: 'hostfi_property_limit: this plan allows 3 properties' });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const result = await insertPropertyWithBilling(db as any, 'u1', { name: 'Cabin' }, { rollbackOnBillingFailure: true });
    expect(result.status).toBe('limit');
  });

  it('still reports other insert failures as errors', async () => {
    const db = fakeDb({ message: 'null value in column "city"' });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const result = await insertPropertyWithBilling(db as any, 'u1', { name: 'Cabin' }, { rollbackOnBillingFailure: true });
    expect(result.status).toBe('error');
  });

  it('inserts when under the allowance', async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const result = await insertPropertyWithBilling(fakeDb(null) as any, 'u1', { name: 'Cabin' }, { rollbackOnBillingFailure: true });
    expect(result.status).toBe('inserted');
  });
});
