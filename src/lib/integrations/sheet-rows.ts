/** Rows of the "Expenses" tab in a host's Google spreadsheet. */

export interface SheetExpense {
  id: string;
  date: string;
  property_name: string;
  category: string;
  amount: number;
  description: string;
  notes: string;
}

export const ID_HEADER = 'HostFi ID';
export const EXPENSE_HEADERS = ['Date', 'Property', 'Category', 'Amount', 'Vendor', 'Notes', 'Receipt', ID_HEADER];

const ID_COLUMN = EXPENSE_HEADERS.indexOf(ID_HEADER);
const UUID_RE = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** A leading apostrophe makes Sheets keep the text as it is, so "=..." from a bill can't run as a formula. */
const text = (value: string) => (value ? `'${value}` : '');

export function toSheetRow(e: SheetExpense): string[] {
  return [e.date, text(e.property_name), text(e.category), `$${e.amount.toFixed(2)}`, text(e.description), text(e.notes), '', e.id];
}

/** Sheets returns a date as the number of days since 1899-12-30. */
function cellDate(cell: unknown): string {
  if (typeof cell !== 'number') return String(cell ?? '').trim();
  return new Date(Date.UTC(1899, 11, 30) + Math.floor(cell) * 86_400_000).toISOString().slice(0, 10);
}

function cellAmount(cell: unknown): number {
  return typeof cell === 'number' ? cell : Number(String(cell ?? '').replace(/[$,\s]/g, ''));
}

const contentKey = (date: string, property: unknown, amount: number, description: unknown) =>
  JSON.stringify([date, amount.toFixed(2), ...[property, description].map(v => String(v ?? '').trim().toLowerCase())]);

/**
 * The expenses that aren't in the sheet yet. A row with our id is that expense, whatever the host
 * changed in it since. Rows from before ids were added are matched by date, property, amount and
 * vendor, one row per expense, so two real expenses that look the same are both kept. That needs
 * every expense: for a single one pass `matchOldRows` false, or it could be taken for its lookalike.
 */
export function missingFromSheet(rows: unknown[][], expenses: SheetExpense[], matchOldRows = true): SheetExpense[] {
  const ids = new Set<string>();
  const withoutId = new Map<string, number>();
  for (const row of rows) {
    const id = String(row[ID_COLUMN] ?? '').trim().toLowerCase();
    if (UUID_RE.test(id)) {
      ids.add(id);
      continue;
    }
    if (!matchOldRows) continue;
    const key = contentKey(cellDate(row[0]), row[1], cellAmount(row[3]), row[4]);
    withoutId.set(key, (withoutId.get(key) ?? 0) + 1);
  }
  return expenses.filter(e => {
    if (ids.has(e.id.toLowerCase())) return false;
    const key = contentKey(e.date, e.property_name, e.amount, e.description);
    const left = withoutId.get(key) ?? 0;
    if (left > 0) withoutId.set(key, left - 1);
    return left === 0;
  });
}
