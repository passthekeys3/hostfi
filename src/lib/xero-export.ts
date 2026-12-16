/**
 * Xero CSV Export for HostFi
 * 
 * Generates CSV files compatible with Xero's manual journal import
 * and bank statement import formats.
 * 
 * Xero CSV Import Formats:
 * 1. Bank Statement: Date, Amount, Payee, Description, Reference
 * 2. Manual Journals: *Date, *Amount, *AccountCode, Description, Reference, TaxType
 * 3. Bills (Accounts Payable): ContactName, InvoiceNumber, InvoiceDate, DueDate, 
 *    Description, Quantity, UnitAmount, AccountCode, TaxType
 * 
 * We generate format 3 (Bills) as it maps best to rental expenses,
 * and format 1 (Bank Statement) as a simpler alternative.
 */

// Xero standard account codes for rental properties
// Users should customize these in Xero to match their chart of accounts.
// All account codes here are placeholders.
const XERO_ACCOUNT_MAP: Record<string, { code: string; name: string }> = {
  // The full mortgage payment goes to a loan (liability) account: principal is not an expense.
  'mortgage': { code: '900', name: 'Loan' },
  // Interest is reclassified out of the loan into an expense account (see generateXeroJournalCSV).
  'mortgage_interest': { code: '800', name: 'Mortgage Interest' },
  'rent': { code: '801', name: 'Rent Expense' },
  'utilities': { code: '810', name: 'Utilities' },
  'electric': { code: '810', name: 'Utilities' },
  'gas': { code: '810', name: 'Utilities' },
  'water': { code: '810', name: 'Utilities' },
  'internet': { code: '810', name: 'Utilities' },
  'insurance': { code: '820', name: 'Insurance' },
  'cleaning': { code: '830', name: 'Cleaning & Maintenance' },
  'maintenance': { code: '830', name: 'Cleaning & Maintenance' },
  'repairs': { code: '835', name: 'Repairs' },
  'supplies': { code: '840', name: 'Supplies' },
  'taxes': { code: '850', name: 'Property Taxes' },
  'management': { code: '860', name: 'Management Fees' },
  'legal': { code: '870', name: 'Legal & Professional' },
  'advertising': { code: '880', name: 'Advertising' },
  'platform_fees': { code: '880', name: 'Advertising' },
  'depreciation': { code: '890', name: 'Depreciation' },
  'travel': { code: '895', name: 'Auto & Travel' },
  'other': { code: '899', name: 'Other Rental Expenses' },
  'uncategorized': { code: '899', name: 'Other Rental Expenses' },
};

// Map Schedule E lines to Xero account codes
const SCHEDULE_E_TO_XERO: Record<number, string> = {
  5: '880',   // Advertising
  6: '895',   // Auto & Travel
  7: '830',   // Cleaning & Maintenance
  8: '860',   // Commissions
  9: '820',   // Insurance
  10: '870',  // Legal & Professional
  11: '860',  // Management Fees
  12: '800',  // Mortgage Interest
  13: '800',  // Other Interest
  14: '835',  // Repairs
  15: '840',  // Supplies
  16: '850',  // Taxes
  17: '810',  // Utilities
  18: '890',  // Depreciation
  19: '899',  // Other, including rent paid
};

// Capitalized improvements (linked to a depreciation asset, or over the $2,500
// de minimis limit) are not Schedule E expenses. They go to a fixed asset account
// and their depreciation is exported as journal entries. Customize in Xero.
const CAPITALIZED_ACCOUNT_CODE = '710';
const ACCUMULATED_DEPRECIATION_CODE = '711';

export interface XeroExpense {
  date: string;          // YYYY-MM-DD
  amount: number;
  vendor: string;
  description: string;
  category: string;
  property_name: string;
  schedule_e_line?: number;
  /** Improvement that is depreciated instead of deducted: exported to a fixed asset account. */
  capitalized?: boolean;
  reference?: string;
}

/** One year of depreciation for one property, exported as a journal (debit 890, credit accumulated depreciation). */
export interface XeroDepreciationEntry {
  date: string;          // YYYY-MM-DD (December 31 of the year)
  amount: number;
  property_name: string;
  description: string;
}

const LOAN_ACCOUNT_CODE = XERO_ACCOUNT_MAP['mortgage'].code;

function accountCodeFor(expense: XeroExpense): string {
  if (expense.capitalized) return CAPITALIZED_ACCOUNT_CODE;
  // Mortgage accounts follow the category, not the Schedule E line (arbitrage interest is line 19 for tax only).
  if (expense.category === 'mortgage' || expense.category === 'mortgage_interest') {
    return XERO_ACCOUNT_MAP[expense.category].code;
  }
  return expense.schedule_e_line
    ? SCHEDULE_E_TO_XERO[expense.schedule_e_line] || '899'
    : XERO_ACCOUNT_MAP[expense.category]?.code || '899';
}

/**
 * Generate Xero Bills Import CSV
 * This is the most complete format -- creates bills in Accounts Payable
 */
export function generateXeroBillsCSV(expenses: XeroExpense[]): string {
  const rows: string[] = [];
  rows.push('*ContactName,*InvoiceNumber,*InvoiceDate,*DueDate,Description,Quantity,*UnitAmount,AccountCode,*TaxType');

  for (const expense of expenses) {
    const accountCode = accountCodeFor(expense);

    const invoiceDate = formatXeroDate(expense.date);
    const dueDate = invoiceDate; // Same as invoice date for past expenses
    const invoiceNum = expense.reference || `HF-${expense.date.replace(/-/g, '')}-${Math.random().toString(36).slice(2, 6)}`;
    const description = `${expense.property_name}: ${expense.description}`.slice(0, 500);
    const contactName = escapeCSV(expense.vendor || 'Unknown Vendor');

    rows.push([
      contactName,
      escapeCSV(invoiceNum),
      invoiceDate,
      dueDate,
      escapeCSV(description),
      '1',
      expense.amount.toFixed(2),
      accountCode,
      'Tax Exempt (0%)',
    ].join(','));
  }

  return rows.join('\n');
}

/**
 * Generate Xero Bank Statement CSV
 * Simpler format for importing into a Xero bank account
 */
export function generateXeroBankStatementCSV(expenses: XeroExpense[]): string {
  const rows: string[] = [];
  rows.push('*Date,*Amount,Payee,Description,Reference');

  for (const expense of expenses) {
    const date = formatXeroDate(expense.date);
    const payee = escapeCSV(expense.vendor || 'Unknown');
    const description = escapeCSV(`${expense.property_name}: ${expense.description}`.slice(0, 500));
    const reference = escapeCSV(expense.reference || '');

    rows.push([
      date,
      (-expense.amount).toFixed(2), // Negative for expenses
      payee,
      description,
      reference,
    ].join(','));
  }

  return rows.join('\n');
}

/**
 * Generate Xero Manual Journal CSV
 * For bulk expense import as journal entries.
 * Mortgage interest is debited to 800 and credited to the loan account (900), moving interest out of the
 * loan balance the payment went to. Account codes are placeholders.
 */
export function generateXeroJournalCSV(expenses: XeroExpense[], depreciation: XeroDepreciationEntry[] = []): string {
  const rows: string[] = [];
  rows.push('*Narration,*Date,*AccountCode,*Debit,Credit,Description,TaxType');

  for (const expense of expenses) {
    const accountCode = accountCodeFor(expense);

    const date = formatXeroDate(expense.date);
    const narration = escapeCSV(`${expense.property_name} - ${expense.vendor || expense.category}`);
    const description = escapeCSV(expense.description.slice(0, 500));

    // Debit the expense account
    rows.push([
      narration,
      date,
      accountCode,
      expense.amount.toFixed(2),
      '',
      description,
      'Tax Exempt (0%)',
    ].join(','));

    // Credit the bank/cash account (standard Xero code 090 for bank). Mortgage interest is a
    // reclassification: the cash already left with the loan payment, so it credits the loan account.
    rows.push([
      narration,
      date,
      expense.category === 'mortgage_interest' ? LOAN_ACCOUNT_CODE : '090',
      '',
      expense.amount.toFixed(2),
      description,
      'Tax Exempt (0%)',
    ].join(','));
  }

  for (const entry of depreciation) {
    if (entry.amount <= 0) continue;
    const date = formatXeroDate(entry.date);
    const narration = escapeCSV(`${entry.property_name} - Depreciation`);
    const description = escapeCSV(entry.description.slice(0, 500));
    rows.push([narration, date, SCHEDULE_E_TO_XERO[18], entry.amount.toFixed(2), '', description, 'Tax Exempt (0%)'].join(','));
    rows.push([narration, date, ACCUMULATED_DEPRECIATION_CODE, '', entry.amount.toFixed(2), description, 'Tax Exempt (0%)'].join(','));
  }

  return rows.join('\n');
}

// --- Helpers ---

function formatXeroDate(dateStr: string): string {
  // Xero expects DD/MM/YYYY
  const [year, month, day] = dateStr.split('-');
  if (!year || !month || !day) return dateStr;
  return `${day}/${month}/${year}`;
}

function escapeCSV(value: string): string {
  if (!value) return '';
  if (value.includes(',') || value.includes('"') || value.includes('\n')) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}
