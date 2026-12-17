/**
 * CSV cell quoting shared by every export (depreciation, CPA package, P&L email,
 * 1099-NEC worksheet, occupancy-tax ledger, owner statements).
 */

/** A plain decimal number such as "-12.50": safe to leave as is, and must stay numeric. */
const PLAIN_NUMBER = /^-?\d+(\.\d+)?$/;

/**
 * Quote a CSV value; neutralize leading formula characters (= + - @ tab CR) in free text so a
 * spreadsheet never runs a name like "=HYPERLINK(...)" as a formula. Plain numbers pass through.
 */
export function csvCell(value: string | number | null): string {
  if (value == null) return '';
  let text = String(value);
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text) && !PLAIN_NUMBER.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

/** Quote a number as text with 2 decimals. Not formula-guarded, so negative amounts stay numeric. */
export function csvAmountCell(value: number | null): string {
  return value == null ? '""' : `"${value.toFixed(2)}"`;
}
