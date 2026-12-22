import { describe, it, expect } from 'vitest';
import type { PlaidTransaction } from '../integrations/plaid';
import { orderForMatching, processTransaction, type Expense, type ProcessingContext } from '../integrations/plaid-matching';

const txn = (transaction_id: string, date: string, o: Partial<PlaidTransaction> = {}): PlaidTransaction => ({
  transaction_id, date, account_id: 'a', amount: 150, name: 'Maria Cleaning', merchant_name: 'Maria Cleaning',
  category: null, personal_finance_category: null, pending: false, payment_channel: 'other', iso_currency_code: 'USD', ...o,
});
const expense = (o: Partial<Expense> = {}): Expense => ({
  id: 'e1', user_id: 'u', property_id: 'p1', category: 'cleaning', description: null, vendor: 'Maria Cleaning',
  amount: 150, date: '2026-12-15', plaid_transaction_id: null, verification_status: 'unverified', source: 'manual', ...o,
});
const context = (existingExpenses: Expense[]): ProcessingContext => ({
  userId: 'u', existingExpenses, ignoredMerchants: [], recurringRules: [], accountMappings: {}, defaultPropertyId: 'p1',
});

/** Runs a batch the way the sync route does. */
function run(txns: PlaidTransaction[], expenses: Expense[]) {
  return Object.fromEntries(orderForMatching(txns, expenses).map(t => {
    const r = processTransaction(t, context(expenses));
    if (r.matched_expense) r.matched_expense.plaid_transaction_id = t.transaction_id;
    return [t.transaction_id, r.action];
  }));
}

describe('bank transaction matching', () => {
  it('matches one logged expense to one payment and adds the other weekly payments', () => {
    const txns = ['2026-12-01', '2026-12-08', '2026-12-15', '2026-12-22'].map(d => txn(d, d));
    expect(run(txns, [expense()])).toEqual({
      '2026-12-15': 'matched', '2026-12-01': 'created', '2026-12-08': 'created', '2026-12-22': 'created',
    });
  });

  it('updates the pending import when the charge posts under a new id', () => {
    const r = processTransaction(
      txn('posted', '2026-12-16', { pending_transaction_id: 'pend' }),
      context([expense({ plaid_transaction_id: 'pend', source: 'plaid' })])
    );
    expect(r.action).toBe('pending_update');
    expect(r.expense_id).toBe('e1');
  });

  it("does not match last month's payment", () => {
    expect(processTransaction(txn('t', '2026-12-15'), context([expense({ date: '2026-11-15' })])).action).toBe('created');
  });

  it('does not match a different vendor on amount alone', () => {
    const e = expense({ vendor: 'Plumber', date: '2026-12-05' });
    expect(processTransaction(txn('t', '2026-12-15', { name: 'Shell', merchant_name: 'Shell' }), context([e])).action).toBe('created');
  });

  it('still matches a bill paid a couple of weeks later', () => {
    expect(processTransaction(txn('t', '2026-12-15'), context([expense({ date: '2026-12-01' })])).action).toBe('matched');
  });

  it('counts only booking platform payouts as revenue', () => {
    const action = (name: string, amount = -300) => processTransaction(txn('t', '2026-12-15', { name, merchant_name: null, amount }), context([])).action;
    expect(action('AIRBNB PAYMENTS')).toBe('revenue');
    expect(action('HOME DEPOT REFUND')).toBe('unknown_deposit');
    expect(action('Transfer from savings')).toBe('unknown_deposit');
  });

  describe('card payments and own-account transfers', () => {
    const action = (o: Partial<PlaidTransaction>, ctx: Partial<ProcessingContext> = {}) =>
      processTransaction(txn('t', '2026-12-15', { merchant_name: null, ...o }), { ...context([]), ...ctx }).action;
    const pfc = (detailed: string) => ({ primary: detailed.split('_').slice(0, 2).join('_'), detailed });

    it('does not import them as expenses', () => {
      expect(action({ name: 'EPAY 1234', personal_finance_category: pfc('LOAN_PAYMENTS_CREDIT_CARD_PAYMENT') })).toBe('own_transfer');
      for (const name of [
        'AMERICAN EXPRESS Company Credit Card payment', 'Payment to Chase card ending in 1234 12/09',
        'Bank of America Credit Card Bill Payment', 'AMERICAN EXPRESS DES:ACH PMT ID:M1234', 'CHASE CREDIT CRD AUTOPAY',
        'Online Banking transfer to CHK 1234 Confirmation# 1', 'Online Transfer to SAV ...1234',
      ]) expect(action({ name }), name).toBe('own_transfer');
    });

    it('covers the matching credit on the card, so it is not offered as income', () => {
      expect(action({ name: 'PAYMENT THANK YOU', amount: -300, personal_finance_category: pfc('LOAN_PAYMENTS_CREDIT_CARD_PAYMENT') })).toBe('own_transfer');
    });

    it('still imports payments to other people, fees, and loans', () => {
      for (const o of [
        { name: 'Zelle payment to Maria Cleaning Conf# 1', personal_finance_category: pfc('TRANSFER_OUT_ACCOUNT_TRANSFER') },
        { name: 'TRANSFER ABC MANAGEMENT LLC:Rent' }, { name: 'External transfer fee - Next Day' }, { name: 'LATE PAYMENT FEE' },
        { name: 'Credit card payment processing fee' }, { name: 'WELLS FARGO MORTGAGE', personal_finance_category: pfc('LOAN_PAYMENTS_MORTGAGE_PAYMENT') },
      ]) expect(action(o), o.name).toBe('created');
    });

    it("follows the host's own rule for that payee", () => {
      const rule = { id: 'r', user_id: 'u', merchant_pattern: 'chase card', category: 'supplies', property_id: null };
      expect(action({ name: 'Payment to Chase card ending in 1234' }, { recurringRules: [rule] })).toBe('created');
    });
  });

  it('skips Target the store but not other businesses with that word', () => {
    const action = (name: string) => processTransaction(txn('t', '2026-12-15', { name, merchant_name: null }), context([])).action;
    for (const n of ['Target', 'TARGET T-1234', 'Target.com', 'TARGET 00012345']) expect(action(n)).toBe('skip_ignored');
    for (const n of ['Target Plumbing', 'Peacock Pools']) expect(action(n)).toBe('created');
  });
});
