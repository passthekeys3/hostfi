import { describe, it, expect } from 'vitest';
import { ALL_EXPENSE_CATEGORIES, type ExpenseCategory } from '../expense-categories';
import {
  SCHEDULE_E_INCOME_LINE,
  SCHEDULE_E_LINES,
  categoryScheduleELine,
  expenseScheduleELine,
  generatePropertyTaxSummary,
  generateTaxInsights,
  getScheduleELinesForPropertyType,
  improvementTreatment,
  mapExpensesToScheduleE,
} from '../tax-mapping';
import { generateScheduleECSV } from '../tax-export';
import type { Expense, Property } from '../types';

const IRS_LINES: Record<number, string> = {
  3: 'Rents received',
  5: 'Advertising',
  6: 'Auto and travel',
  7: 'Cleaning and maintenance',
  8: 'Commissions',
  9: 'Insurance',
  10: 'Legal and professional fees',
  11: 'Management fees',
  12: 'Mortgage interest paid to banks, etc.',
  13: 'Other interest',
  14: 'Repairs',
  15: 'Supplies',
  16: 'Taxes',
  17: 'Utilities',
  18: 'Depreciation expense or depletion',
  19: 'Other',
};

function expense(category: ExpenseCategory, amount = 10): Expense {
  return {
    id: category,
    user_id: 'u',
    property_id: 'p',
    category,
    description: null,
    vendor: null,
    amount,
    date: '2026-01-01',
    frequency: 'one-time',
    is_recurring: false,
    recurring_expense_id: null,
    source: 'manual',
    status: 'paid',
    payment_method: null,
    notes: null,
    receipt_url: null,
    utility_account_id: null,
    billing_period_start: null,
    billing_period_end: null,
    due_date: null,
    raw_email_id: null,
    confidence_score: null,
    created_at: '',
    updated_at: '',
    paid_at: null,
  };
}

const property = {
  id: 'p',
  user_id: 'u',
  name: 'Unit',
  address_line1: '1 Main',
  city: 'LA',
  state: 'CA',
  zip: '90001',
  property_type: 'str',
  bedrooms: 1,
  bathrooms: 1,
  created_at: '',
  updated_at: '',
} as Property;

describe('Schedule E line map', () => {
  it('matches the 2025 IRS Schedule E lines', () => {
    expect(SCHEDULE_E_INCOME_LINE).toBe(3);
    for (const line of SCHEDULE_E_LINES) {
      expect(line.description).toBe(IRS_LINES[line.line]);
    }
    expect(SCHEDULE_E_LINES.map(line => line.line)).toEqual([
      3, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19,
    ]);
    expect(SCHEDULE_E_LINES.find(line => line.line === 3)?.income).toBe(true);
    expect(SCHEDULE_E_LINES.filter(line => line.income).map(line => line.line)).toEqual([3]);
  });

  it('assigns every owner category to exactly one expense line', () => {
    const expected: Record<ExpenseCategory, number> = {
      cleaning: 7,
      insurance: 9,
      management: 11,
      // Full payments are never deducted (checked as null below); 0 is a placeholder.
      mortgage: 0,
      mortgage_interest: 12,
      maintenance: 14,
      supplies: 15,
      taxes: 16,
      utility: 17,
      // Improvements are not mapped by category: see the improvement tests below.
      improvement: 19,
      rent: 19,
      subscription: 19,
      other: 19,
    };
    for (const category of ALL_EXPENSE_CATEGORIES) {
      // The full mortgage payment is never deducted: see the mortgage tests below.
      if (category === 'mortgage') {
        expect(expenseScheduleELine(expense(category), 'str')).toBeNull();
        continue;
      }
      expect(categoryScheduleELine(category, 'str')).toBe(expected[category]);
    }
    const assigned = getScheduleELinesForPropertyType('str')
      .filter(line => !line.income)
      .flatMap(line => line.categories);
    expect(new Set(assigned).size).toBe(assigned.length);
  });

  it('files arbitrage rent on line 19 and does not treat it as mortgage interest', () => {
    expect(categoryScheduleELine('mortgage_interest', 'arbitrage')).toBe(19);
    expect(categoryScheduleELine('rent', 'arbitrage')).toBe(19);
    expect(expenseScheduleELine(expense('mortgage'), 'arbitrage')).toBeNull();
    expect(getScheduleELinesForPropertyType('arbitrage').some(line => line.line === 12)).toBe(false);
    const mapped = mapExpensesToScheduleE(
      [expense('rent', 2200), expense('cleaning', 150), expense('maintenance', 80)],
      'arbitrage'
    );
    expect(mapped.find(line => line.line === 19)?.amount).toBe(2200);
    expect(mapped.find(line => line.line === 7)?.amount).toBe(150);
    expect(mapped.find(line => line.line === 14)?.amount).toBe(80);
    expect(mapped.find(line => line.line === 3)?.income).toBe(true);
  });

  it('does not count rents received as a deduction', () => {
    const summary = generatePropertyTaxSummary(property, [expense('cleaning', 100)]);
    expect(summary.totalDeductions).toBe(100);
    expect(summary.lineItems.find(line => line.line === 3)?.amount).toBe(0);
  });

  it('exports rents on line 3', () => {
    const summary = generatePropertyTaxSummary(property, [expense('cleaning', 40)]);
    const csv = generateScheduleECSV([summary], '2026', { p: [{ payout_amount: 500 }] });
    expect(csv).toContain(',3,Rents received,500.00,2026');
    expect(csv).not.toContain(',5,Rents received');
    expect(csv).toContain(',7,"Cleaning and maintenance",40.00,2026');
  });
});

describe('depreciation and improvements on Schedule E', () => {
  const improvement = (id: string, amount: number) => ({ ...expense('improvement', amount), id });

  it('line 18 is the depreciation from the schedules, not improvement expenses', () => {
    const summary = generatePropertyTaxSummary(property, [improvement('i1', 4000)], { depreciation: 1234.5 });
    const line18 = summary.lineItems.find(l => l.line === 18);
    expect(line18?.amount).toBe(1234.5);
    expect(line18?.expenses).toEqual([]);
    expect(summary.totalDeductions).toBe(1234.5);
  });

  it('treats improvements of $2,500 or less as de minimis on line 19', () => {
    const summary = generatePropertyTaxSummary(property, [improvement('i1', 2500), expense('other', 40)]);
    const line19 = summary.lineItems.find(l => l.line === 19);
    expect(line19?.amount).toBe(2540);
    expect(line19?.notes?.join(' ')).toContain('de minimis safe-harbor improvements');
    expect(line19?.notes?.join(' ')).toContain('($2,500 or less each). Attach the de minimis election statement to your return.');
    expect(line19?.notes?.join(' ')).not.toContain('Improvements of $2,500 or less are deducted');
    expect(summary.lineItems.find(l => l.line === 18)).toBeUndefined();
    expect(summary.deMinimisImprovementTotal).toBe(2500);
    expect(summary.needsAssetExpenses).toEqual([]);
  });

  it('does not deduct unlinked improvements over $2,500 anywhere and flags them', () => {
    const summary = generatePropertyTaxSummary(property, [improvement('i1', 2500.01)]);
    expect(summary.totalDeductions).toBe(0);
    expect(summary.lineItems.some(l => l.line === 18 || l.line === 19)).toBe(false);
    expect(summary.needsAssetExpenses.map(e => e.id)).toEqual(['i1']);
    expect(summary.needsAssetTotal).toBe(2500.01);
    const insights = generateTaxInsights([summary]);
    expect(insights.some(i => i.type === 'warning' && i.message.includes('add it as an asset'))).toBe(true);
  });

  it('excludes improvements linked to an asset from every line, whatever the amount', () => {
    const linked = new Set(['small', 'big']);
    const summary = generatePropertyTaxSummary(
      property,
      [improvement('small', 300), improvement('big', 9000)],
      { depreciation: 500, linkedExpenseIds: linked }
    );
    expect(summary.totalDeductions).toBe(500);
    expect(summary.lineItems.find(l => l.line === 19)).toBeUndefined();
    expect(summary.needsAssetExpenses).toEqual([]);
    expect(improvementTreatment(improvement('big', 9000), linked)).toBe('linked');
  });

  it('no longer says improvements may need to be depreciated', () => {
    const summary = generatePropertyTaxSummary(property, [improvement('i1', 400)]);
    const insights = generateTaxInsights([summary]);
    expect(insights.some(i => i.message.includes('may need to be depreciated'))).toBe(false);
  });

  it('exports line 18 from depreciation and notes the de minimis election', () => {
    const summary = generatePropertyTaxSummary(property, [improvement('i1', 400)], { depreciation: 800 });
    const csv = generateScheduleECSV([summary], '2026', {});
    expect(csv).toContain(',18,"Depreciation expense or depletion",800.00,2026');
    expect(csv).toContain(',19,"Other",400.00,2026');
    expect(csv).toContain('Attach the de minimis election statement to your return.');
  });

  it('maps single expenses to a line or to none', () => {
    expect(expenseScheduleELine(improvement('a', 100))).toBe(19);
    expect(expenseScheduleELine(improvement('a', 3000))).toBeNull();
    expect(expenseScheduleELine(improvement('a', 100), 'str', new Set(['a']))).toBeNull();
    expect(expenseScheduleELine(expense('cleaning'))).toBe(7);
  });

  it('puts the de minimis insight in one sentence', () => {
    const summary = generatePropertyTaxSummary(property, [improvement('i1', 400)]);
    const message = generateTaxInsights([summary]).find(i => i.message.includes('de minimis'))?.message ?? '';
    expect(message).toBe('$400.00 of improvements ($2,500 or less each) are deducted on line 19 under the de minimis safe harbor. Attach the de minimis election statement to your return.');
  });

  describe('mortgage payments and interest', () => {
    it('does not deduct the full mortgage payment', () => {
      const summary = generatePropertyTaxSummary(property, [expense('mortgage', 2000)]);
      expect(summary.totalDeductions).toBe(0);
      expect(summary.lineItems.some(l => l.line !== 12 && l.amount > 0)).toBe(false);
      expect(summary.lineItems.find(l => l.line === 12)?.amount).toBe(0);
      expect(expenseScheduleELine(expense('mortgage'), 'str')).toBeNull();
    });

    it('deducts mortgage interest on line 12 for owners', () => {
      const summary = generatePropertyTaxSummary(property, [expense('mortgage', 2000), expense('mortgage_interest', 700)]);
      expect(summary.lineItems.find(l => l.line === 12)?.amount).toBe(700);
      expect(summary.totalDeductions).toBe(700);
      expect(expenseScheduleELine(expense('mortgage_interest'), 'str')).toBe(12);
    });

    it('deducts mortgage interest on line 19 for arbitrage properties', () => {
      const arbitrage = { ...property, property_type: 'arbitrage' } as Property;
      const summary = generatePropertyTaxSummary(arbitrage, [expense('mortgage', 2000), expense('mortgage_interest', 700)]);
      expect(summary.lineItems.find(l => l.line === 12)).toBeUndefined();
      expect(summary.lineItems.find(l => l.line === 19)?.amount).toBe(700);
      expect(expenseScheduleELine(expense('mortgage_interest'), 'arbitrage')).toBe(19);
    });

    it('exposes the non-deducted payment total and notes it under line 12', () => {
      const summary = generatePropertyTaxSummary(property, [expense('mortgage', 2000), expense('mortgage', 1500), expense('mortgage_interest', 900)]);
      expect(summary.mortgagePaymentTotal).toBe(3500);
      expect(summary.mortgageInterestTotal).toBe(900);
      const note = summary.lineItems.find(l => l.line === 12)?.notes?.join(' ');
      expect(note).toContain('Mortgage payments not deducted: $3,500.');
      expect(note).toContain('Form 1098');
    });

    it('warns when there are payments but no interest', () => {
      const without = generateTaxInsights([generatePropertyTaxSummary(property, [expense('mortgage', 2000)])]);
      expect(without.some(i => i.type === 'warning' && i.message.includes('no mortgage interest'))).toBe(true);
      const withInterest = generateTaxInsights([generatePropertyTaxSummary(property, [expense('mortgage', 2000), expense('mortgage_interest', 600)])]);
      expect(withInterest.some(i => i.message.includes('no mortgage interest'))).toBe(false);
    });

    it('exports only the interest in the CSV and notes the payments', () => {
      const summary = generatePropertyTaxSummary(property, [expense('mortgage', 2000), expense('mortgage_interest', 700)]);
      const csv = generateScheduleECSV([summary], '2026', {});
      expect(csv).toContain(',12,"Mortgage interest paid to banks, etc.",700.00,2026');
      expect(csv).toContain('Mortgage payments not deducted: $2,000.');
    });
  });
});

describe('mortgage insight money format', () => {
  it('shows cents in the missing-interest warning', () => {
    const property = { id: 'p1', name: 'Cabin', property_type: 'str' } as Property;
    const expenses = [{ id: 'e1', property_id: 'p1', amount: 1942.5, category: 'mortgage', date: '2026-03-01' }] as Expense[];
    const summary = generatePropertyTaxSummary(property, expenses);
    const messages = generateTaxInsights([summary]).map(i => i.message).join(' ');
    expect(messages).toContain('$1,942.50 in mortgage payments');
  });
});
