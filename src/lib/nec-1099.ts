/**
 * 1099-NEC vendor rollup.
 * Thresholds follow IRS instructions. This does not file a return and it
 * never accepts a full TIN.
 *
 * 2026: file Form 1099-NEC for nonemployee compensation of at least $2,000.
 * https://www.irs.gov/instructions/i1099mec
 * Payments before 2026 used $600:
 * https://www.irs.gov/businesses/small-businesses-self-employed/am-i-required-to-file-a-form-1099-or-other-information-return
 * After 2026 the IRS adjusts the amount for inflation. This module does not guess it.
 */

export interface NecThreshold {
  taxYear: number;
  /** Null when the IRS has not published a fixed dollar amount this module should hardcode. */
  amount: number | null;
  source: string;
}

const BEFORE_2026 = "IRS: for payments made before 2026, the Form 1099-NEC reporting threshold is $600. https://www.irs.gov/businesses/small-businesses-self-employed/am-i-required-to-file-a-form-1099-or-other-information-return";
const YEAR_2026 = "IRS Instructions for Forms 1099-MISC and 1099-NEC (Rev. December 2026): file Form 1099-NEC for each person to whom you paid at least $2,000 for services. https://www.irs.gov/instructions/i1099mec";
const AFTER_2026 = "IRS Publication 1099: for payments after 2026 the reporting threshold is adjusted for inflation. HostFi does not estimate that amount. https://www.irs.gov/publications/p1099";

export function necThreshold(taxYear: number): NecThreshold {
  if (taxYear < 2026) return { taxYear, amount: 600, source: BEFORE_2026 };
  if (taxYear === 2026) return { taxYear, amount: 2000, source: YEAR_2026 };
  return { taxYear, amount: null, source: AFTER_2026 };
}

/** Why the host says a vendor needs no 1099-NEC. Stored on vendor_tax_profiles.exempt_reason. */
export const NEC_EXEMPT_REASONS = ['corporation', 'paid_by_card', 'government', 'rent_or_mortgage', 'payroll', 'card_payment_or_transfer', 'other'] as const;
export type NecExemptReason = (typeof NEC_EXEMPT_REASONS)[number];

export const NEC_EXEMPT_REASON_LABELS: Record<NecExemptReason, string> = {
  corporation: 'Paid a corporation',
  paid_by_card: 'Paid by card or PayPal (the processor reports it on a 1099-K)',
  government: 'Government agency (taxes, fees)',
  rent_or_mortgage: 'Rent or mortgage',
  payroll: 'Payroll or wages (reported on a W-2, not a 1099)',
  card_payment_or_transfer: 'Credit card payment or bank transfer (not a vendor)',
  other: 'Other reason',
};

/**
 * Bank imports often name the vendor with the raw bank description, such as "ACH Electronic Credit
 * GUSTO PAY 123456" or "AUTOMATIC PAYMENT - THANK". This spots the common non-vendor shapes so the
 * page can say what the line probably is. It never changes the numbers; the host decides.
 */
export function describeLikelyNonVendor(name: string): { reason: NecExemptReason; text: string } | null {
  // Bank text often runs words together ("CreditGUSTO"), so the long names are matched without word edges.
  if (/gusto|paychex|payroll|justworks|rippling|\badp\b/i.test(name)) {
    return {
      reason: 'payroll',
      text: 'This looks like a payroll provider. Wages are reported on a W-2, not a 1099-NEC.',
    };
  }
  if (/\b(automatic payment|autopay|payment\s*-?\s*thank|thank you|online payment|online transfer|transfer|deposit)\b/i.test(name)) {
    return {
      reason: 'card_payment_or_transfer',
      text: 'This looks like a credit card payment or a bank transfer, not a payment to a vendor.',
    };
  }
  return null;
}

export function isNecExemptReason(value: unknown): value is NecExemptReason {
  return typeof value === 'string' && (NEC_EXEMPT_REASONS as readonly string[]).includes(value);
}

/**
 * Expense categories that are not nonemployee compensation, so they never count toward the
 * 1099-NEC threshold or the W-9 warning. A mortgage lender reports interest to you on Form 1098,
 * taxes go to the government, and insurers and utilities are businesses you buy from.
 * Rent can still need Form 1099-MISC, so the page says so; this module only keeps it out of the NEC list.
 */
export const NON_NEC_CATEGORIES: readonly string[] = [
  'mortgage', 'mortgage_interest', 'taxes', 'rent', 'insurance', 'electric', 'gas', 'water', 'internet', 'trash',
];

export function isNonNecCategory(category: string | null | undefined): boolean {
  return Boolean(category) && NON_NEC_CATEGORIES.includes(category as string);
}

export interface VendorPayment {
  id?: string;
  description?: string | null;
  notes?: string | null;
  vendor: string | null;
  amount: number;
  date: string;
  status: string;
  paidAt?: string | null;
  category: string;
}

export interface VendorTaxProfile {
  vendorKey: string;
  w9OnFile: boolean;
  tinLast4: string | null;
  /** Set when the host marked this vendor as needing no 1099-NEC. */
  exemptReason?: NecExemptReason | null;
}

/**
 * reportable: counts toward the threshold and the W-9 warning.
 * category_excluded: every paid dollar is in a category that is not nonemployee compensation.
 * marked_exempt: the host marked the vendor as needing no 1099-NEC.
 */
export type NecReportingStatus = 'reportable' | 'category_excluded' | 'marked_exempt';

/** One paid expense behind a vendor row, so the host can see what the money was for. */
export interface VendorPaymentDetail {
  id: string | null;
  date: string;
  amount: number;
  category: string;
  description: string | null;
  notes: string | null;
}

export interface VendorRollupRow {
  vendorKey: string;
  vendorName: string;
  /** Paid dollars in categories that can be nonemployee compensation. */
  amount: number;
  expenseCount: number;
  categories: string[];
  /** Paid dollars in categories that are never reported on a 1099-NEC, such as mortgage interest or taxes. */
  excludedAmount: number;
  excludedCategories: string[];
  /** Every paid expense for this vendor in the tax year, newest first. */
  payments: VendorPaymentDetail[];
  w9OnFile: boolean;
  tinLast4: string | null;
  exemptReason: NecExemptReason | null;
  status: NecReportingStatus;
  atOrOverThreshold: boolean | null;
}

export interface VendorRollup {
  threshold: NecThreshold;
  rows: VendorRollupRow[];
  unassignedAmount: number;
  unassignedCount: number;
}

/** Normalizes a vendor name into the key used by vendor_tax_profiles and vendor_w9_requests. */
export function normalizeVendorKey(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

/** Accept only four digits. A longer TIN is refused rather than trimmed into storage. */
export function tinLast4OrReject(value: string): { ok: true; last4: string | null } | { ok: false; reason: string } {
  const trimmed = value.trim();
  if (!trimmed) return { ok: true, last4: null };
  if (!/^\d+$/.test(trimmed)) return { ok: false, reason: "Use digits only." };
  if (trimmed.length !== 4) {
    return { ok: false, reason: "Enter only the last 4 digits. HostFi does not store a full TIN." };
  }
  return { ok: true, last4: trimmed };
}

function roundMoney(n: number): number {
  return Math.round(n * 100) / 100;
}

function isPaid(payment: VendorPayment): boolean {
  return payment.status === "paid" || Boolean(payment.paidAt);
}

export function rollupVendors(
  payments: VendorPayment[],
  profiles: VendorTaxProfile[],
  taxYear: number
): VendorRollup {
  const threshold = necThreshold(taxYear);
  const profileByKey = new Map(profiles.map(profile => [profile.vendorKey, profile]));
  const groups = new Map<string, {
    spellings: Map<string, number>;
    amount: number;
    count: number;
    categories: Set<string>;
    excludedAmount: number;
    excludedCategories: Set<string>;
    payments: VendorPaymentDetail[];
  }>();
  let unassignedAmount = 0;
  let unassignedCount = 0;

  for (const payment of payments) {
    if (!isPaid(payment)) continue;
    if (!payment.date || Number(payment.date.slice(0, 4)) !== taxYear) continue;
    const raw = payment.vendor?.trim() || "";
    if (!raw) {
      unassignedAmount = roundMoney(unassignedAmount + (payment.amount || 0));
      unassignedCount += 1;
      continue;
    }
    const key = normalizeVendorKey(raw);
    let group = groups.get(key);
    if (!group) {
      group = { spellings: new Map(), amount: 0, count: 0, categories: new Set(), excludedAmount: 0, excludedCategories: new Set(), payments: [] };
      groups.set(key, group);
    }
    group.spellings.set(raw, (group.spellings.get(raw) || 0) + 1);
    group.payments.push({
      id: payment.id ?? null,
      date: payment.date,
      amount: payment.amount || 0,
      category: payment.category,
      description: payment.description?.trim() || null,
      notes: payment.notes?.trim() || null,
    });
    if (isNonNecCategory(payment.category)) {
      group.excludedAmount = roundMoney(group.excludedAmount + (payment.amount || 0));
      group.excludedCategories.add(payment.category);
      continue;
    }
    group.amount = roundMoney(group.amount + (payment.amount || 0));
    group.count += 1;
    if (payment.category) group.categories.add(payment.category);
  }

  const rows = [...groups.entries()].map(([key, group]) => {
    let vendorName = key;
    let seen = -1;
    for (const [spelling, count] of group.spellings) {
      if (count > seen) {
        vendorName = spelling;
        seen = count;
      }
    }
    const profile = profileByKey.get(key);
    const exemptReason = isNecExemptReason(profile?.exemptReason) ? profile.exemptReason : null;
    const status: NecReportingStatus = exemptReason
      ? 'marked_exempt'
      : group.count === 0 ? 'category_excluded' : 'reportable';
    // Only a vendor that can be reported is compared with the threshold.
    const atOrOverThreshold = threshold.amount == null
      ? null
      : status === 'category_excluded' ? false : group.amount >= threshold.amount;
    return {
      vendorKey: key,
      vendorName,
      amount: group.amount,
      expenseCount: group.count,
      categories: [...group.categories].sort(),
      excludedAmount: group.excludedAmount,
      excludedCategories: [...group.excludedCategories].sort(),
      payments: group.payments.sort((a, b) => b.date.localeCompare(a.date)),
      w9OnFile: profile?.w9OnFile || false,
      tinLast4: profile?.tinLast4 || null,
      exemptReason,
      status,
      atOrOverThreshold,
    };
  }).sort((a, b) => b.amount - a.amount || a.vendorName.localeCompare(b.vendorName));

  return { threshold, rows, unassignedAmount, unassignedCount };
}

/**
 * Vendors at or over the reporting threshold with no W-9 on file. Uses the rollup's
 * own threshold, so a year with no fixed threshold never flags anyone. Vendors in non-NEC
 * categories or marked as needing no 1099 are left out.
 */
export function vendorsMissingW9(rollup: VendorRollup): VendorRollupRow[] {
  return rollup.rows.filter(row => row.status === 'reportable' && row.atOrOverThreshold === true && !row.w9OnFile);
}

function csvCell(value: string | number | null): string {
  if (value == null) return "";
  return `"${String(value).replace(/"/g, '""')}"`;
}

export function necRollupCsv(rollup: VendorRollup): string {
  const header = [
    "Tax year",
    "Payee name",
    "TIN last 4",
    "W-9 on file",
    "Amount paid",
    "Expense count",
    "Categories",
    "At or over reporting threshold",
    "Reporting status",
    "Why not reported",
    "Amount in categories not reported on a 1099-NEC",
    "Threshold",
    "Threshold source",
  ];
  const body = rollup.rows.map(row => [
    rollup.threshold.taxYear,
    row.vendorName,
    row.tinLast4 || "",
    row.w9OnFile ? "yes" : "no",
    row.amount.toFixed(2),
    row.expenseCount,
    row.categories.join("; "),
    row.atOrOverThreshold == null ? "" : row.atOrOverThreshold ? "yes" : "no",
    row.status === 'reportable' ? 'reportable' : row.status === 'marked_exempt' ? 'marked: no 1099-NEC needed' : 'category not reported on a 1099-NEC',
    row.exemptReason ? NEC_EXEMPT_REASON_LABELS[row.exemptReason] : row.excludedCategories.join("; "),
    row.excludedAmount.toFixed(2),
    rollup.threshold.amount == null ? "" : rollup.threshold.amount.toFixed(2),
    rollup.threshold.source,
  ].map(csvCell).join(","));
  const disclaimer = csvCell("This file is a worksheet for a 1099 filing service. HostFi did not file Form 1099-NEC. It stores at most the last 4 digits of a TIN, not a full SSN or EIN. Backup withholding is not tracked. Corporations and some payees are exempt; this export does not decide that.");
  return [disclaimer, header.map(csvCell).join(","), ...body].join("\n");
}
