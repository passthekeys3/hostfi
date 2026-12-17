import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => ({
  getAllowance: vi.fn(),
  reconcile: vi.fn(),
}));

vi.mock('@/lib/property-billing', () => ({
  getUserAllowance: h.getAllowance,
  reconcileBillingBestEffort: h.reconcile,
}));
vi.mock('@/lib/auth', () => ({ authenticateRequest: vi.fn() }));
vi.mock('@/lib/crypto', () => ({ encryptCredentials: vi.fn() }));

import { getUserPropertyAllowance, reconcileBillingAfterPmsImport } from '../integrations/pms-route-helpers';

const supabase = {} as never;

beforeEach(() => vi.clearAllMocks());

describe('getUserPropertyAllowance', () => {
  it('returns the shared billing allowance', async () => {
    const allowance = { plan: 'pro', subscriptionId: 'sub_1', included: 10, max: 250, billable: true };
    h.getAllowance.mockResolvedValue(allowance);
    expect(await getUserPropertyAllowance(supabase, 'u1')).toBe(allowance);
    expect(h.getAllowance).toHaveBeenCalledWith(supabase, 'u1');
  });
});

describe('reconcileBillingAfterPmsImport', () => {
  it('reconciles once when properties were imported and the account is billable', async () => {
    await reconcileBillingAfterPmsImport(supabase, 'u1', { billable: true }, 4);
    expect(h.reconcile).toHaveBeenCalledTimes(1);
    expect(h.reconcile).toHaveBeenCalledWith(supabase, 'u1');
  });

  it('does nothing when nothing was imported', async () => {
    await reconcileBillingAfterPmsImport(supabase, 'u1', { billable: true }, 0);
    expect(h.reconcile).not.toHaveBeenCalled();
  });

  it('does nothing for accounts that cannot be billed (free or comped)', async () => {
    await reconcileBillingAfterPmsImport(supabase, 'u1', { billable: false }, 3);
    expect(h.reconcile).not.toHaveBeenCalled();
  });
});
