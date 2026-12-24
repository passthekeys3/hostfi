/**
 * Plaid Transaction Matching Engine
 * 
 * Handles intelligent matching of bank transactions to existing expenses,
 * deduplication, revenue detection, and smart categorization.
 */

import type { PlaidTransaction } from './plaid';

// ──────────────────────────────────────────────
// Types
// ──────────────────────────────────────────────

export interface Expense {
  id: string;
  user_id: string;
  property_id: string;
  category: string;
  description: string | null;
  vendor: string | null;
  amount: number;
  date: string;
  plaid_transaction_id: string | null;
  verification_status: string;
  source: string;
}

export interface RecurringRule {
  id: string;
  user_id: string;
  merchant_pattern: string;
  category: string;
  property_id: string | null;
}

export interface MatchResult {
  type: 'confident' | 'possible' | 'none';
  expense: Expense | null;
  score: number;
  needsReview: boolean;
}

export interface RevenueResult {
  isRevenue: boolean;
  platform: string | null;
}

export interface RuleResult {
  category: string;
  property_id: string | null;
}

// ──────────────────────────────────────────────
// Constants
// ──────────────────────────────────────────────

// Default list of personal merchants to ignore
export const DEFAULT_IGNORED_MERCHANTS = [
  'starbucks',
  'mcdonald\'s',
  'uber eats',
  'doordash',
  'netflix',
  'spotify',
  'apple.com',
  'amazon prime',
  'walmart grocery',
  'target',
  'costco',
  'trader joe\'s',
  'whole foods',
  'chipotle',
  'chick-fil-a',
  'dunkin',
  'panera',
  'grubhub',
  'postmates',
  'instacart',
  'hulu',
  'disney+',
  'hbo max',
  'paramount+',
  'peacock',
  'apple music',
  'youtube premium',
  'audible',
];

// Everyday words above that are also part of other business names ("Target Plumbing").
const AMBIGUOUS_MERCHANTS = ['target', 'peacock'];

// Revenue platforms (short-term rental / property management)
const REVENUE_PLATFORMS = [
  { pattern: 'airbnb', platform: 'airbnb' },
  { pattern: 'vrbo', platform: 'vrbo' },
  { pattern: 'homeaway', platform: 'vrbo' },
  { pattern: 'booking.com', platform: 'booking_com' },
  { pattern: 'stripe', platform: 'direct' },
  { pattern: 'guesty', platform: 'other' },
  { pattern: 'hostaway', platform: 'other' },
  { pattern: 'ownerrez', platform: 'other' },
  { pattern: 'lodgify', platform: 'other' },
  { pattern: 'hospitable', platform: 'other' },
  { pattern: 'smartbnb', platform: 'other' },
];

/** An expense further than this from the bank date is a different payment (e.g. last month's). */
const MAX_MATCH_DAYS = 25;

const DAY_MS = 1000 * 60 * 60 * 24;

function daysApart(a: string, b: string): number {
  return Math.abs(new Date(a).getTime() - new Date(b).getTime()) / DAY_MS;
}

// ──────────────────────────────────────────────
// Utility Functions
// ──────────────────────────────────────────────

/**
 * Normalize a merchant/vendor name for comparison
 */
function normalizeName(name: string | null | undefined): string {
  if (!name) return '';
  return name
    .toLowerCase()
    .replace(/\s+(inc|llc|ltd|corp|co|company|corporation)\.?$/i, '')
    .replace(/[^a-z0-9]/g, '')
    .trim();
}

/**
 * Calculate string similarity using simple overlap
 */
function calculateNameSimilarity(a: string, b: string): number {
  const normA = normalizeName(a);
  const normB = normalizeName(b);
  
  if (!normA || !normB) return 0;
  if (normA === normB) return 1.0;
  
  // Check if one contains the other
  if (normA.includes(normB) || normB.includes(normA)) return 0.8;
  
  // Check if they start the same
  const minLen = Math.min(normA.length, normB.length);
  let matchLen = 0;
  for (let i = 0; i < minLen; i++) {
    if (normA[i] === normB[i]) matchLen++;
    else break;
  }
  
  if (matchLen >= 5) return 0.6;
  if (matchLen >= 3) return 0.4;
  
  return 0;
}

/**
 * Calculate date proximity score
 */
function calculateDateScore(txnDate: string, expenseDate: string): number {
  const txn = new Date(txnDate);
  const exp = new Date(expenseDate);
  const diffDays = Math.abs((txn.getTime() - exp.getTime()) / (1000 * 60 * 60 * 24));
  
  if (diffDays === 0) return 1.0;
  if (diffDays <= 1) return 0.9;
  if (diffDays <= 3) return 0.7;
  if (diffDays <= 7) return 0.4;
  if (diffDays <= 14) return 0.2;
  return 0;
}

/**
 * Calculate amount match score
 */
function calculateAmountScore(txnAmount: number, expenseAmount: number): number {
  const absA = Math.abs(txnAmount);
  const absB = Math.abs(expenseAmount);
  
  if (absA === absB) return 1.0;
  
  const diff = Math.abs(absA - absB);
  const percentDiff = diff / Math.max(absA, absB);
  
  if (percentDiff <= 0.01) return 0.95; // Within 1%
  if (percentDiff <= 0.05) return 0.7;  // Within 5%
  if (percentDiff <= 0.1) return 0.5;   // Within 10%
  if (percentDiff <= 0.2) return 0.3;   // Within 20%
  
  return 0;
}

// ──────────────────────────────────────────────
// Main Functions
// ──────────────────────────────────────────────

interface Payment {
  name: string;
  amount: number;
  date: string;
}

/** Above this score, two records are treated as the same payment without asking the host. */
const CONFIDENT_SCORE = 1.5;

/** How alike two payments are, or null when they can't be the same one. */
function paymentScore(payment: Payment, recorded: Payment): number | null {
  // Skip if amounts are way off (>50% difference)
  if (Math.abs(payment.amount - recorded.amount) / Math.max(recorded.amount, 1) > 0.5) return null;
  if (daysApart(payment.date, recorded.date) > MAX_MATCH_DAYS) return null;

  const dateScore = calculateDateScore(payment.date, recorded.date);
  const nameScore = calculateNameSimilarity(payment.name, recorded.name);
  // The same amount alone doesn't make it the same payment.
  if (nameScore === 0 && dateScore < 0.7) return null;
  return calculateAmountScore(payment.amount, recorded.amount) + dateScore + nameScore;
}

/** Whether two records are confidently the same payment, by the rule the bank sync uses. */
export function isSamePayment(payment: Payment, recorded: Payment): boolean {
  return (paymentScore(payment, recorded) ?? 0) > CONFIDENT_SCORE;
}

/**
 * Match a Plaid transaction to existing expenses
 * Returns the best match or null if no good match found
 */
function matchTransactionToExpense(
  transaction: PlaidTransaction,
  existingExpenses: Expense[]
): MatchResult {
  // Skip if we've already processed this transaction
  const alreadyLinked = existingExpenses.find(
    e => e.plaid_transaction_id === transaction.transaction_id
  );
  if (alreadyLinked) {
    return { type: 'none', expense: alreadyLinked, score: 0, needsReview: false };
  }

  // Only match expenses (positive amounts in Plaid)
  if (transaction.amount <= 0) {
    return { type: 'none', expense: null, score: 0, needsReview: false };
  }

  const merchantName = transaction.merchant_name || transaction.name;
  let bestMatch: { expense: Expense; score: number } | null = null;

  for (const expense of existingExpenses) {
    // Skip already linked expenses
    if (expense.plaid_transaction_id) continue;
    
    const totalScore = paymentScore(
      { name: merchantName, amount: Math.abs(transaction.amount), date: transaction.date },
      { name: expense.vendor || expense.description || '', amount: expense.amount, date: expense.date }
    );
    if (totalScore === null) continue;

    if (!bestMatch || totalScore > bestMatch.score) {
      bestMatch = { expense, score: totalScore };
    }
  }

  if (!bestMatch) {
    return { type: 'none', expense: null, score: 0, needsReview: false };
  }

  // Scoring thresholds
  if (bestMatch.score > CONFIDENT_SCORE) {
    return { 
      type: 'confident', 
      expense: bestMatch.expense, 
      score: bestMatch.score,
      needsReview: false 
    };
  }
  
  if (bestMatch.score >= 1.0) {
    return { 
      type: 'possible', 
      expense: bestMatch.expense, 
      score: bestMatch.score,
      needsReview: true 
    };
  }

  return { type: 'none', expense: null, score: bestMatch.score, needsReview: false };
}

/**
 * Check if a merchant should be ignored (personal expense)
 */
function isIgnoredMerchant(
  merchantName: string | null | undefined,
  userIgnoredList: string[] = []
): boolean {
  if (!merchantName) return false;
  
  const normalized = normalizeName(merchantName);
  
  // Check user's custom ignored list
  for (const ignored of userIgnoredList) {
    if (normalizeName(ignored) === normalized) return true;
    if (normalized.includes(normalizeName(ignored))) return true;
  }
  
  // Check default ignored list
  for (const ignored of DEFAULT_IGNORED_MERCHANTS) {
    const name = normalizeName(ignored);
    if (AMBIGUOUS_MERCHANTS.includes(name)) {
      if (new RegExp(`^${name}(tv|com|stores?|t?\\d.*)*$`).test(normalized)) return true;
    } else if (normalized.includes(name)) {
      return true;
    }
  }
  
  return false;
}

/**
 * Detect if a transaction is revenue (money coming in)
 * Checks for known STR/rental platforms
 */
export function detectRevenue(transaction: PlaidTransaction): RevenueResult {
  // Revenue = negative amount in Plaid (money coming in)
  if (transaction.amount >= 0) {
    return { isRevenue: false, platform: null };
  }

  const merchantName = `${transaction.merchant_name || ''} ${transaction.name || ''}`.toLowerCase();

  for (const { pattern, platform } of REVENUE_PLATFORMS) {
    if (merchantName.includes(pattern)) {
      return { isRevenue: true, platform };
    }
  }

  // Money in from anywhere else could be a refund, a transfer, a loan or a paycheck.
  return { isRevenue: false, platform: null };
}

/** Plaid categories for money that only moves between the host's own accounts. */
const OWN_MONEY_CATEGORIES = [
  'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT',
  'TRANSFER_OUT_SAVINGS',
  'TRANSFER_OUT_INVESTMENT_AND_RETIREMENT_FUNDS',
];

const CARD_PAYMENT_NAME = /\bcredit c(?:ar|r)d\b.*\b(?:payment|pmt|autopay|epay)\b|\bpayment to\b.*\bcard ending\b|\bamerican express\b.*\bach pmt\b/i;
const OWN_TRANSFER_NAME = /\btransfer to (?:chk|checking|sav|savings)\b/i;
const FEE_NAME = /\b(?:fee|fees|interest|finance charge)\b/i;

/**
 * A credit card payment or a transfer to the host's own account. Neither is a cost: the card's
 * purchases are, and counting both would double them. Zelle, wires and other transfers to people
 * are not included, because those are often how a host pays a cleaner or the rent.
 */
export function isOwnMoneyMovement(transaction: PlaidTransaction): boolean {
  if (OWN_MONEY_CATEGORIES.includes(transaction.personal_finance_category?.detailed ?? '')) return true;
  const name = `${transaction.merchant_name || ''} ${transaction.name || ''}`;
  return (CARD_PAYMENT_NAME.test(name) || OWN_TRANSFER_NAME.test(name)) && !FEE_NAME.test(name);
}

/**
 * Apply recurring rules to categorize a transaction
 */
function applyRecurringRule(
  transaction: PlaidTransaction,
  rules: RecurringRule[]
): RuleResult | null {
  const merchantName = (transaction.merchant_name || transaction.name || '').toLowerCase();

  for (const rule of rules) {
    const pattern = rule.merchant_pattern.toLowerCase();
    if (merchantName.includes(pattern)) {
      return {
        category: rule.category,
        property_id: rule.property_id,
      };
    }
  }

  return null;
}

/**
 * Handle pending transactions
 * Finds existing expenses that match a pending transaction's settled version
 */
function findPendingMatch(
  settledTransaction: PlaidTransaction,
  existingExpenses: Expense[]
): Expense | null {
  if (settledTransaction.pending) return null;

  const merchantName = settledTransaction.merchant_name || settledTransaction.name;
  const txnDate = new Date(settledTransaction.date);

  for (const expense of existingExpenses) {
    // Must be a Plaid-sourced expense (likely from when it was pending)
    if (expense.source !== 'plaid') continue;
    if (expense.plaid_transaction_id) continue; // Already linked

    // Check merchant match
    const nameScore = calculateNameSimilarity(merchantName, expense.vendor || expense.description || '');
    if (nameScore < 0.6) continue;

    // Check amount (within 10%)
    const amountScore = calculateAmountScore(settledTransaction.amount, expense.amount);
    if (amountScore < 0.5) continue;

    // Check date (within 5 days for pending → settled)
    const expDate = new Date(expense.date);
    const daysDiff = Math.abs((txnDate.getTime() - expDate.getTime()) / (1000 * 60 * 60 * 24));
    if (daysDiff > 5) continue;

    return expense;
  }

  return null;
}

/**
 * Process a batch of transactions with full matching logic
 */
export interface ProcessedTransaction {
  transaction: PlaidTransaction;
  action: 'skip_ignored' | 'skip_duplicate' | 'matched' | 'created' | 'revenue' | 'unknown_deposit' | 'own_transfer' | 'pending_update';
  expense_id?: string;
  revenue_id?: string;
  matched_expense?: Expense;
  needs_review?: boolean;
  category?: string;
  property_id?: string | null;
}

export interface ProcessingContext {
  userId: string;
  existingExpenses: Expense[];
  ignoredMerchants: string[];
  recurringRules: RecurringRule[];
  accountMappings: Record<string, string>; // plaid_account_id → property_id
  defaultPropertyId?: string;
}

/**
 * Order a batch so each logged expense is claimed by its own bank transaction: ones with the
 * same amount within a day of a logged expense go first, then the rest by date.
 */
export function orderForMatching(transactions: PlaidTransaction[], expenses: Expense[]): PlaidTransaction[] {
  const hasOwnExpense = (t: PlaidTransaction) =>
    expenses.some(e => !e.plaid_transaction_id && e.amount === t.amount && daysApart(t.date, e.date) <= 1);
  return transactions
    .map(t => ({ t, rank: hasOwnExpense(t) ? 0 : 1 }))
    .sort((a, b) => a.rank - b.rank || a.t.date.localeCompare(b.t.date))
    .map(({ t }) => t);
}

/**
 * Work out what to do with one transaction. After saving a match, the caller must set
 * plaid_transaction_id on that entry of context.existingExpenses: a logged expense stands
 * for one payment, so it can only be matched once.
 */
export function processTransaction(
  transaction: PlaidTransaction,
  context: ProcessingContext
): ProcessedTransaction {
  const merchantName = transaction.merchant_name || transaction.name;

  // 1. Check if ignored merchant
  if (isIgnoredMerchant(merchantName, context.ignoredMerchants)) {
    return { transaction, action: 'skip_ignored' };
  }

  // 2. Check if already processed
  const existing = context.existingExpenses.find(
    e => e.plaid_transaction_id === transaction.transaction_id
  );
  if (existing) {
    return { transaction, action: 'skip_duplicate', expense_id: existing.id };
  }

  // A posted transaction gets a new id. Update the expense imported while it was pending,
  // so the same charge is not added twice.
  if (transaction.pending_transaction_id && transaction.amount > 0) {
    const pendingExpense = context.existingExpenses.find(
      e => e.plaid_transaction_id === transaction.pending_transaction_id
    );
    if (pendingExpense) {
      return {
        transaction,
        action: 'pending_update',
        expense_id: pendingExpense.id,
        matched_expense: pendingExpense,
      };
    }
  }

  // 3. Check if revenue
  const revenueResult = detectRevenue(transaction);
  if (revenueResult.isRevenue) {
    return {
      transaction,
      action: 'revenue',
      property_id: context.accountMappings[transaction.account_id] || context.defaultPropertyId,
    };
  }

  // 4. Apply recurring rules
  const ruleResult = transaction.amount > 0 ? applyRecurringRule(transaction, context.recurringRules) : null;

  // A rule the host set for this payee wins over our guess that it isn't a cost.
  if (!ruleResult && isOwnMoneyMovement(transaction)) return { transaction, action: 'own_transfer' };

  if (transaction.amount <= 0) return { transaction, action: 'unknown_deposit' };

  const category = ruleResult?.category;
  const rulePropertyId = ruleResult?.property_id;

  // 5. Try to match to existing expense
  const matchResult = matchTransactionToExpense(transaction, context.existingExpenses);

  if (matchResult.type === 'confident' && matchResult.expense) {
    return {
      transaction,
      action: 'matched',
      matched_expense: matchResult.expense,
      expense_id: matchResult.expense.id,
      needs_review: false,
    };
  }

  if (matchResult.type === 'possible' && matchResult.expense) {
    return {
      transaction,
      action: 'matched',
      matched_expense: matchResult.expense,
      expense_id: matchResult.expense.id,
      needs_review: true,
    };
  }

  // 6. Check if this is a settled version of a pending transaction
  if (!transaction.pending) {
    const pendingMatch = findPendingMatch(transaction, context.existingExpenses);
    if (pendingMatch) {
      return {
        transaction,
        action: 'pending_update',
        expense_id: pendingMatch.id,
        matched_expense: pendingMatch,
      };
    }
  }

  // 7. Create new expense
  const propertyId = rulePropertyId 
    || context.accountMappings[transaction.account_id] 
    || context.defaultPropertyId;

  return {
    transaction,
    action: 'created',
    category,
    property_id: propertyId,
  };
}
