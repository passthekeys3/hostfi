import { describe, it, expect } from 'vitest';
import { planChangeSummary } from '../plan-change-summary';

const base = {
  fromPlan: 'pro' as const,
  toPlan: 'business' as const,
  fromInterval: 'month' as const,
  toInterval: 'month' as const,
  propertyCount: 12,
  trialing: false,
};

describe('planChangeSummary', () => {
  it('says the change is prorated', () => {
    expect(planChangeSummary(base)[0]).toMatch(/prorated on your next invoice/);
  });

  it('names the new per-property price when extras remain', () => {
    const lines = planChangeSummary({ ...base, fromPlan: 'business', toPlan: 'pro', propertyCount: 30 });
    expect(lines.join(' ')).toContain('20 extra properties at $2.50/month each');
  });

  it('uses the yearly price when switching to yearly', () => {
    const lines = planChangeSummary({ ...base, fromPlan: 'pro', toPlan: 'pro', toInterval: 'year', propertyCount: 12 });
    expect(lines.join(' ')).toContain('$24/year');
    expect(lines.join(' ')).toContain('billed yearly');
  });

  it('says the extra charge goes away when the new plan covers every property', () => {
    expect(planChangeSummary(base).join(' ')).toContain('extra-property charge goes away');
  });

  it('warns that Business ends a trial and that a Pro interval change keeps it', () => {
    expect(planChangeSummary({ ...base, trialing: true })[0]).toMatch(/ends your free trial/);
    expect(
      planChangeSummary({ ...base, toPlan: 'pro', toInterval: 'year', trialing: true })[0]
    ).toMatch(/trial continues/);
  });
});
