import { describe, it, expect } from 'vitest';
import {
  ALL_EXPENSE_CATEGORIES,
  CASH_EXCLUDED_CATEGORIES,
  EXPENSE_CATEGORY_CONFIG,
  isCashExpense,
} from '../expense-categories';
import { parseCSV, autoDetectMappings, transformToExpenses } from '../csv-parser';

describe('cash expense helper', () => {
  it('excludes mortgage interest but keeps the mortgage payment and everything else', () => {
    expect(CASH_EXCLUDED_CATEGORIES).toEqual(['mortgage_interest']);
    expect(isCashExpense({ category: 'mortgage_interest' })).toBe(false);
    expect(isCashExpense({ category: 'mortgage' })).toBe(true);
    for (const category of ALL_EXPENSE_CATEGORIES.filter(c => c !== 'mortgage_interest')) {
      expect(isCashExpense({ category })).toBe(true);
    }
  });

  it('labels the two mortgage categories', () => {
    expect(EXPENSE_CATEGORY_CONFIG.mortgage.label).toBe('Mortgage payment');
    expect(EXPENSE_CATEGORY_CONFIG.mortgage_interest.label).toBe('Mortgage interest');
    expect(ALL_EXPENSE_CATEGORIES).toContain('mortgage_interest');
  });
});

describe('CSV category keywords', () => {
  function categoryFor(description: string) {
    const { headers, rows } = parseCSV(`Date,Amount,Description,Property\n2026-01-05,100,${description},Unit`);
    return transformToExpenses(rows, autoDetectMappings(headers), [])[0].category;
  }

  it('maps interest wording to mortgage_interest', () => {
    expect(categoryFor('Mortgage interest')).toBe('mortgage_interest');
    expect(categoryFor('Form 1098 interest')).toBe('mortgage_interest');
    expect(categoryFor('Interest paid')).toBe('mortgage_interest');
  });

  it('keeps mortgage and loan as the mortgage payment', () => {
    expect(categoryFor('Monthly mortgage')).toBe('mortgage');
    expect(categoryFor('Loan payment')).toBe('mortgage');
  });
});
