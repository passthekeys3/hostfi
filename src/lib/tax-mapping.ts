import { type Expense, type Property } from './types';
import { type ExpenseCategory } from './expense-categories';
import { DE_MINIMIS_LIMIT } from './depreciation';

export { DE_MINIMIS_LIMIT };

export const DE_MINIMIS_LABEL = 'De minimis safe-harbor improvements';
export const DE_MINIMIS_NOTE = 'Attach the de minimis election statement to your return.';

/**
 * Categories that are never a Schedule E deduction. The full mortgage payment
 * is cash flow only: principal is not deductible, so the interest is entered
 * separately as mortgage_interest (Form 1098).
 */
export const NON_DEDUCTIBLE_CATEGORIES: readonly string[] = ['mortgage'];

export const MORTGAGE_NOT_DEDUCTED_NOTE =
  'Add the interest from your Form 1098 as a Mortgage interest expense.';

export type PropertyType = Property['property_type'];

// Schedule E (Form 1040) Part I, confirmed against the 2025 IRS instructions:
// line 3 rents received, lines 5–19 expenses. Line numbers are not stored on
// expenses; exports compute them from category.
export interface ScheduleELine {
  line: number;
  description: string;
  categories: ExpenseCategory[];
  /** Income line. Not included in total deductions. */
  income?: boolean;
  ownerOnly?: boolean;
  consultCPA?: boolean;
}

export const SCHEDULE_E_INCOME_LINE = 3;

export const SCHEDULE_E_LINES: ScheduleELine[] = [
  { line: 3, description: 'Rents received', categories: [], income: true },
  { line: 5, description: 'Advertising', categories: [] },
  { line: 6, description: 'Auto and travel', categories: [] },
  { line: 7, description: 'Cleaning and maintenance', categories: ['cleaning'] },
  { line: 8, description: 'Commissions', categories: [] },
  { line: 9, description: 'Insurance', categories: ['insurance'] },
  { line: 10, description: 'Legal and professional fees', categories: [] },
  { line: 11, description: 'Management fees', categories: ['management'] },
  { line: 12, description: 'Mortgage interest paid to banks, etc.', categories: ['mortgage_interest'], ownerOnly: true },
  { line: 13, description: 'Other interest', categories: [] },
  { line: 14, description: 'Repairs', categories: ['maintenance'] },
  { line: 15, description: 'Supplies', categories: ['supplies'] },
  { line: 16, description: 'Taxes', categories: ['taxes'] },
  { line: 17, description: 'Utilities', categories: ['utility'] },
  // Line 18 is the year's depreciation from the asset schedules, not expenses.
  { line: 18, description: 'Depreciation expense or depletion', categories: [], consultCPA: true },
  { line: 19, description: 'Other', categories: ['rent', 'subscription', 'other'] },
];

export function getScheduleELinesForPropertyType(propertyType: PropertyType): ScheduleELine[] {
  return SCHEDULE_E_LINES.flatMap(line => {
    if (propertyType !== 'arbitrage') return [line];
    if (line.line === 12) return [];
    if (line.line === 19) {
      return [{
        ...line,
        description: 'Other (including rent paid)',
        categories: ['rent', 'subscription', 'other', 'mortgage_interest'],
      }];
    }
    return [line];
  });
}

export function categoryScheduleELine(category: string, propertyType: PropertyType = 'str'): number {
  const match = getScheduleELinesForPropertyType(propertyType).find(line =>
    (line.categories as string[]).includes(category)
  );
  return match?.line ?? 19;
}

export type ImprovementTreatment = 'linked' | 'de_minimis' | 'needs_asset';

/**
 * How an improvement expense is treated:
 * - linked to a depreciation asset: excluded (the asset's depreciation covers it)
 * - $2,500 or less, not linked: de minimis safe harbor, Schedule E line 19
 * - over $2,500, not linked: not deducted anywhere until it is added as an asset
 */
export function improvementTreatment(
  expense: Pick<Expense, 'id' | 'amount'>,
  linkedExpenseIds: ReadonlySet<string> = new Set()
): ImprovementTreatment {
  if (linkedExpenseIds.has(expense.id)) return 'linked';
  return expense.amount <= DE_MINIMIS_LIMIT ? 'de_minimis' : 'needs_asset';
}

/** Schedule E line an expense is deducted on, or null when it is not deducted (linked or needs an asset, or a full mortgage payment). */
export function expenseScheduleELine(
  expense: Pick<Expense, 'id' | 'amount' | 'category'>,
  propertyType: PropertyType = 'str',
  linkedExpenseIds: ReadonlySet<string> = new Set()
): number | null {
  if (NON_DEDUCTIBLE_CATEGORIES.includes(expense.category)) return null;
  if (expense.category === 'improvement') {
    return improvementTreatment(expense, linkedExpenseIds) === 'de_minimis' ? 19 : null;
  }
  return categoryScheduleELine(expense.category, propertyType);
}

export interface DepreciationTaxContext {
  /** This property's depreciation for the selected year (dollars), from the schedules. */
  depreciation?: number;
  /** Ids of expenses linked to a depreciation asset. */
  linkedExpenseIds?: ReadonlySet<string>;
}

function formatMoney(n: number): string {
  return `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export interface MappedExpense {
  expense: Expense;
  line: number;
  lineDescription: string;
}

export interface ScheduleELineTotal {
  line: number;
  description: string;
  amount: number;
  expenses: Expense[];
  income?: boolean;
  consultCPA?: boolean;
  /** Short explanations shown under the line (and in exports). */
  notes?: string[];
}

function sumByCategory(expenses: Expense[], category: string): number {
  return expenses.filter(exp => exp.category === category).reduce((sum, exp) => sum + exp.amount, 0);
}

export function mapExpensesToScheduleE(
  expenses: Expense[],
  propertyType: PropertyType,
  context: DepreciationTaxContext = {}
): ScheduleELineTotal[] {
  const lines = getScheduleELinesForPropertyType(propertyType);
  const linked = context.linkedExpenseIds ?? new Set<string>();
  const result: ScheduleELineTotal[] = [];
  // Lines kept even at $0 because they carry a note the owner needs to see.
  const keepWhenZero = new Set<number>();

  for (const lineDef of lines) {
    let matchingExpenses = expenses.filter(exp =>
      lineDef.categories.includes(exp.category)
    );
    const notes: string[] = [];
    let total = 0;

    if (lineDef.line === 18) {
      total = context.depreciation ?? 0;
      notes.push('Depreciation from your HostFi depreciation schedules. Confirm lives, conventions and bonus with your CPA.');
    } else {
      if (lineDef.line === 19) {
        const deMinimis = expenses.filter(
          exp => exp.category === 'improvement' && improvementTreatment(exp, linked) === 'de_minimis'
        );
        if (deMinimis.length > 0) {
          matchingExpenses = [...matchingExpenses, ...deMinimis];
          const deMinimisTotal = deMinimis.reduce((sum, exp) => sum + exp.amount, 0);
          notes.push(`Includes ${formatMoney(deMinimisTotal)} of de minimis safe-harbor improvements ($${DE_MINIMIS_LIMIT.toLocaleString()} or less each). ${DE_MINIMIS_NOTE}`);
        }
      }
      if (lineDef.line === 12) {
        const mortgagePaid = sumByCategory(expenses, 'mortgage');
        if (mortgagePaid > 0) {
          notes.push(`Mortgage payments not deducted: ${formatMoney(mortgagePaid)}. ${MORTGAGE_NOT_DEDUCTED_NOTE}`);
          keepWhenZero.add(12);
        }
      }
      total = matchingExpenses.reduce((sum, exp) => sum + exp.amount, 0);
    }

    result.push({
      line: lineDef.line,
      description: lineDef.description,
      amount: total,
      expenses: matchingExpenses,
      income: lineDef.income,
      consultCPA: lineDef.consultCPA,
      notes: notes.length > 0 ? notes : undefined,
    });
  }

  return result
    .filter(line => line.amount > 0 || line.income || keepWhenZero.has(line.line))
    .sort((a, b) => a.line - b.line);
}

export interface PropertyTaxSummary {
  property: Property;
  lineItems: ScheduleELineTotal[];
  totalDeductions: number;
  /** All improvement expenses for the year, however they are treated. */
  improvementTotal: number;
  /** Improvements of $2,500 or less deducted on line 19 (de minimis safe harbor). */
  deMinimisImprovementTotal: number;
  /** Improvements over $2,500 not linked to an asset. Not deducted until added as assets. */
  needsAssetExpenses: Expense[];
  needsAssetTotal: number;
  /** Full mortgage payments for the year. Cash flow only: never deducted. */
  mortgagePaymentTotal: number;
  /** Mortgage interest entered for the year (deducted on line 12 for owners, line 19 for arbitrage). */
  mortgageInterestTotal: number;
  missingCategories: string[];
}

export function generatePropertyTaxSummary(
  property: Property,
  expenses: Expense[],
  context: DepreciationTaxContext = {}
): PropertyTaxSummary {
  const propertyExpenses = expenses.filter(exp => exp.property_id === property.id);
  const lineItems = mapExpensesToScheduleE(propertyExpenses, property.property_type, context);
  
  const totalDeductions = lineItems.reduce((sum, line) => {
    if (line.income || line.line === SCHEDULE_E_INCOME_LINE) return sum;
    return sum + line.amount;
  }, 0);

  const linked = context.linkedExpenseIds ?? new Set<string>();
  const improvements = propertyExpenses.filter(exp => exp.category === 'improvement');
  const improvementTotal = improvements.reduce((sum, exp) => sum + exp.amount, 0);
  const deMinimisImprovementTotal = improvements
    .filter(exp => improvementTreatment(exp, linked) === 'de_minimis')
    .reduce((sum, exp) => sum + exp.amount, 0);
  const needsAssetExpenses = improvements.filter(exp => improvementTreatment(exp, linked) === 'needs_asset');
  const needsAssetTotal = needsAssetExpenses.reduce((sum, exp) => sum + exp.amount, 0);

  const mortgagePaymentTotal = sumByCategory(propertyExpenses, 'mortgage');
  const mortgageInterestTotal = sumByCategory(propertyExpenses, 'mortgage_interest');

  // Check for common missing deductions
  const missingCategories: string[] = [];
  const hasAdvertising = propertyExpenses.some(exp => exp.description?.toLowerCase().includes('advertising'));
  const hasAutoTravel = propertyExpenses.some(exp => exp.description?.toLowerCase().includes('travel') || exp.description?.toLowerCase().includes('auto'));
  
  if (!hasAdvertising) missingCategories.push('advertising');
  if (!hasAutoTravel) missingCategories.push('auto/travel');

  return {
    property,
    lineItems,
    totalDeductions,
    improvementTotal,
    deMinimisImprovementTotal,
    needsAssetExpenses,
    needsAssetTotal,
    mortgagePaymentTotal,
    mortgageInterestTotal,
    missingCategories,
  };
}

export interface TaxInsight {
  type: 'positive' | 'warning' | 'negative' | 'info';
  message: string;
}

/** Properties with mortgage payments entered but no mortgage interest. */
export function summariesMissingMortgageInterest(summaries: PropertyTaxSummary[]): PropertyTaxSummary[] {
  return summaries.filter(s => s.mortgagePaymentTotal > 0 && s.mortgageInterestTotal === 0);
}

export function missingMortgageInterestMessage(s: PropertyTaxSummary): string {
  return `${s.property.name} has ${formatMoney(s.mortgagePaymentTotal)} in mortgage payments but no mortgage interest. Payments are not deducted. ${MORTGAGE_NOT_DEDUCTED_NOTE}`;
}

/** Improvements over the de minimis limit that are not linked to an asset, or null when there are none. */
export function needsAssetSummary(summaries: PropertyTaxSummary[]): { count: number; total: number; message: string } | null {
  const count = summaries.reduce((sum, s) => sum + s.needsAssetExpenses.length, 0);
  const total = summaries.reduce((sum, s) => sum + s.needsAssetTotal, 0);
  if (count === 0) return null;
  return {
    count,
    total,
    message: `${count} improvement expense${count === 1 ? '' : 's'} over $${DE_MINIMIS_LIMIT.toLocaleString()} (${formatMoney(total)}) ${count === 1 ? 'is' : 'are'} not deducted yet — add ${count === 1 ? 'it as an asset' : 'them as assets'} so the depreciation is deducted on line 18`,
  };
}

export function generateTaxInsights(summaries: PropertyTaxSummary[], extraWarnings: string[] = []): TaxInsight[] {
  const insights: TaxInsight[] = [];
  
  const totalDeductions = summaries.reduce((sum, s) => sum + s.totalDeductions, 0);
  insights.push({
    type: 'positive',
    message: `Your total deductible expenses: $${totalDeductions.toLocaleString()}`,
  });

  const needsAsset = needsAssetSummary(summaries);
  if (needsAsset) {
    insights.push({ type: 'warning', message: needsAsset.message });
  }

  for (const s of summariesMissingMortgageInterest(summaries)) {
    insights.push({ type: 'warning', message: missingMortgageInterestMessage(s) });
  }

  const deMinimisTotal = summaries.reduce((sum, s) => sum + s.deMinimisImprovementTotal, 0);
  if (deMinimisTotal > 0) {
    insights.push({
      type: 'info',
      message: `${formatMoney(deMinimisTotal)} of improvements ($${DE_MINIMIS_LIMIT.toLocaleString()} or less each) are deducted on line 19 under the de minimis safe harbor. ${DE_MINIMIS_NOTE}`,
    });
  }

  for (const message of extraWarnings) {
    insights.push({ type: 'warning', message });
  }

  const cleaningTotal = summaries.reduce((sum, s) => {
    const cleaningLine = s.lineItems.find(l => l.description.includes('Cleaning'));
    return sum + (cleaningLine?.amount || 0);
  }, 0);
  if (cleaningTotal > 500) {
    insights.push({
      type: 'info',
      message: `You have $${cleaningTotal.toLocaleString()} in cleaning expenses — ensure you're tracking per-turnover vs deep clean separately for accurate reporting`,
    });
  }

  const allMissing = new Set<string>();
  summaries.forEach(s => s.missingCategories.forEach(c => allMissing.add(c)));
  if (allMissing.size > 0) {
    insights.push({
      type: 'warning',
      message: `Missing common deductions: You haven't logged any ${[...allMissing].join(' or ')} expenses — are you tracking these elsewhere?`,
    });
  }

  return insights;
}

export function getPropertyTypeLabel(type: PropertyType): string {
  switch (type) {
    case 'str': return 'Short-term rental (owner)';
    case 'ltr': return 'Long-term rental (owner)';
    case 'arbitrage': return 'Rental arbitrage';
    case 'primary': return 'Primary residence';
    default: return type;
  }
}
