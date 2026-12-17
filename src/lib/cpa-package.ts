/**
 * Year-end CPA package. Pure: takes data the app has already loaded and returns
 * the files, a status per section and the open items. All tax logic comes from
 * the existing generators; this module only assembles them.
 */
import type { ConventionElections } from './depreciation';
import { depreciationCsv, buildWorksheetLines, csvAmountCell, csvCell, form4562Html } from './depreciation-export';
import { escapeHtml } from './escape-html';
import { parseReceiptPath } from './receipt-files';
import type { CpaReceiptInclusion } from './receipt-bundle';
import { getCategoryConfig } from './expense-categories';
import { buildOccupancyLedger, occupancyLedgerCsv, type FilingCadence, type OccupancyRate, type OccupancyRemittance } from './occupancy-tax';
import { rollupVendors, necRollupCsv, type VendorTaxProfile } from './nec-1099';
import {
  isBankDeposit,
  platformLabel,
  reconcilePlatforms,
  reconciliationCsv,
  type UserReconciliationInputs,
} from './payout-reconciliation';
import { STANDARD_RATE_NOTE, estimatedRateMessage, formatYearMileageRate, mileageCsv, tripsInYear } from './mileage';
import { buildScheduleESummaries, excludedDepositsMessage, isRevenueInYear, selectLineThreeRevenue, type ScheduleERevenueRow } from './schedule-e';
import {
  CPA_NOTE,
  loopholeStatus,
  materialParticipationTests,
  participationCsv,
  participationSummary,
  stayClassification,
  yearStay,
} from './str-loophole';
import {
  expenseScheduleELine,
  getPropertyTypeLabel,
  improvementTreatment,
  missingMortgageInterestMessage,
  needsAssetSummary,
  summariesMissingMortgageInterest,
  type PropertyTaxSummary,
} from './tax-mapping';
import { generateScheduleECSV, generateScheduleEHTML, generateTXF } from './tax-export';
import type { DepreciationAsset, Expense, MileageTrip, ParticipationEntry, Property } from './types';

/** Expenses at or above this amount (dollars) should have a receipt on file. */
export const RECEIPT_REQUIRED_AMOUNT = 75;

/** Revenue fields the package reads. Satisfied by the dashboard's RevenueEntry rows. */
export interface CpaRevenueRow extends ScheduleERevenueRow {
  id?: string;
  platform?: string | null;
  source?: string | null;
  guest_name?: string | null;
  confirmation_code?: string | null;
  platform_fee?: number | null;
  check_out?: string | null;
  nights?: number | null;
  notes?: string | null;
}

export interface CpaPackageInput {
  year: number;
  /** Used for the README and cover sheet. Defaults to now. */
  generatedAt?: Date;
  properties: Property[];
  expenses: Expense[];
  revenue: CpaRevenueRow[];
  assets: DepreciationAsset[];
  /** Per-year depreciation convention elections (mid-quarter). */
  conventions?: ConventionElections;
  participation: ParticipationEntry[];
  /** Mileage log. Optional: omitted means no trips. */
  mileage?: MileageTrip[];
  /** Saved 1099-K figures keyed by platform (tax_reconciliations rows for the year). */
  reconciliations: Record<string, UserReconciliationInputs>;
  vendorProfiles: VendorTaxProfile[];
  occupancyRates: OccupancyRate[];
  occupancyRemittances: OccupancyRemittance[];
  /** The occupancy page defaults to quarterly and does not store the choice. */
  occupancyCadence?: FilingCadence;
  /** Receipt files fetched for the ZIP. Omit when none were fetched (the ledger then says "not in this ZIP"). */
  receipts?: CpaReceiptInclusion;
}

export type SectionId = 'schedule-e' | 'depreciation' | '1099-k' | '1099-nec' | 'occupancy-tax' | 'str-tracker' | 'ledgers';

export interface SectionStatus {
  id: SectionId;
  label: string;
  /** Page where the host fixes things for this section. */
  href: string;
  status: 'ready' | 'open_items' | 'no_data';
  openItemCount: number;
  /** Paths inside the package folder. Empty when there is no data. */
  files: string[];
  folder: string;
  holds: string;
}

export interface OpenItem {
  id: string;
  section: SectionId;
  message: string;
  href: string;
}

export interface CpaFile {
  path: string;
  content: string;
}

export interface CpaPackage {
  folder: string;
  zipName: string;
  files: CpaFile[];
  sections: SectionStatus[];
  openItems: OpenItem[];
}

export function cpaPackageFolder(year: number): string {
  return `hostfi-cpa-package-${year}`;
}

const SECTION_META: Record<SectionId, { label: string; href: string; folder: string; holds: string }> = {
  'schedule-e': { label: 'Schedule E', href: '/dashboard/tax', folder: 'schedule-e', holds: 'Schedule E by property as CSV, a printable report and a TurboTax TXF file' },
  'depreciation': { label: 'Depreciation', href: '/dashboard/depreciation', folder: 'depreciation', holds: 'Depreciation by asset (CSV) and a Form 4562 style worksheet' },
  '1099-k': { label: '1099-K', href: '/dashboard/reconciliation', folder: '1099-k', holds: 'Bookings compared with the 1099-K gross you entered, by platform' },
  '1099-nec': { label: '1099-NEC', href: '/dashboard/nec', folder: '1099-nec', holds: 'Paid vendors for the year with W-9 status and the reporting threshold' },
  'occupancy-tax': { label: 'Occupancy tax', href: '/dashboard/occupancy-tax', folder: 'occupancy-tax', holds: 'Occupancy tax ledger by filing period, using the rates you entered' },
  'str-tracker': { label: 'STR tracker', href: '/dashboard/str-tracker', folder: 'str-tracker', holds: 'Participation hours log and short-term rental status by property' },
  'ledgers': { label: 'Ledgers', href: '/dashboard/expenses', folder: 'ledgers', holds: 'Every expense and every revenue entry for the year' },
};

const SECTION_ORDER: SectionId[] = ['schedule-e', 'depreciation', '1099-k', '1099-nec', 'occupancy-tax', 'str-tracker', 'ledgers'];

const money = (n: number) => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// ---------------------------------------------------------------------------
// Ledger helpers
// ---------------------------------------------------------------------------

/** The "Schedule E line" cell for an expense: a line number or why it is not on a line. */
export function ledgerScheduleELine(
  expense: Pick<Expense, 'id' | 'amount' | 'category'>,
  propertyType: Property['property_type'] | null,
  linkedExpenseIds: ReadonlySet<string>
): string {
  if (propertyType === 'primary') return 'Not on Schedule E (primary residence)';
  const line = expenseScheduleELine(expense, propertyType ?? 'str', linkedExpenseIds);
  if (line != null) return String(line);
  if (expense.category === 'improvement') {
    return improvementTreatment(expense, linkedExpenseIds) === 'linked' ? 'Depreciated' : 'Add as asset';
  }
  return 'Not deducted';
}

/** The ledger's Receipt cell: the ZIP path when the file is in the package, else what is known about it. */
export function ledgerReceiptCell(expense: Pick<Expense, 'id' | 'receipt_url'>, zipPaths: Readonly<Record<string, string>>): string {
  const zipPath = zipPaths[expense.id];
  if (zipPath) return `attached (${zipPath})`;
  if (parseReceiptPath(expense.receipt_url)) return 'attached in HostFi (not in this ZIP)';
  return expense.receipt_url ?? '';
}

/** True when this expense should have a receipt and has none saved. */
export function needsReceipt(expense: Pick<Expense, 'amount' | 'receipt_url' | 'category'>, propertyType: Property['property_type'] | null): boolean {
  if (propertyType === 'primary') return false;
  // Mortgage entries come from lender statements (Form 1098), not receipts.
  if (expense.category === 'mortgage' || expense.category === 'mortgage_interest') return false;
  return expense.amount >= RECEIPT_REQUIRED_AMOUNT && !expense.receipt_url;
}

function expensesLedgerCsv(year: number, expenses: Expense[], properties: Property[], linked: ReadonlySet<string>, zipPaths: Readonly<Record<string, string>>): string {
  const byId = new Map(properties.map(p => [p.id, p]));
  const rows = expenses
    .filter(e => e.date.startsWith(String(year)))
    .sort((a, b) => a.date.localeCompare(b.date) || (byId.get(a.property_id)?.name ?? '').localeCompare(byId.get(b.property_id)?.name ?? ''));
  const header = ['Date', 'Property', 'Vendor', 'Description', 'Category', 'Schedule E line', 'Amount', 'Status', 'Source', 'Receipt', 'Receipt missing'];
  const body = rows.map(e => {
    const property = byId.get(e.property_id);
    const type = property?.property_type ?? null;
    return [
      csvCell(e.date),
      csvCell(property?.name ?? 'Unknown property'),
      csvCell(e.vendor ?? ''),
      csvCell(e.description ?? ''),
      csvCell(getCategoryConfig(e.category).label),
      csvCell(ledgerScheduleELine(e, type, linked)),
      csvAmountCell(e.amount),
      csvCell(e.status),
      csvCell(e.source),
      csvCell(ledgerReceiptCell(e, zipPaths)),
      csvCell(needsReceipt(e, type) ? 'Yes' : ''),
    ].join(',');
  });
  return [header.map(h => csvCell(h)).join(','), ...body].join('\n');
}

function revenueLedgerCsv(year: number, revenue: CpaRevenueRow[], properties: Property[]): string {
  const names = new Map(properties.map(p => [p.id, p.name]));
  const rows = revenue
    .filter(r => isRevenueInYear(r, year))
    .sort((a, b) => (a.check_in || a.payout_date || a.date || '').localeCompare(b.check_in || b.payout_date || b.date || ''));
  const excluded = new Set<CpaRevenueRow>(Object.values(selectLineThreeRevenue(revenue, year).excludedRows).flat());
  const header = ['Property', 'Platform', 'Type', 'Guest', 'Reference', 'Check-in', 'Check-out', 'Gross amount', 'Platform fee', 'Payout amount', 'Counted on line 3', 'Amount used for Schedule E line 3'];
  const body = rows.map(r => [
    csvCell(names.get(r.property_id) ?? 'Unknown property'),
    csvCell(platformLabel(r.platform || 'other')),
    csvCell(isBankDeposit(r) ? 'Bank deposit import' : 'Booking'),
    csvCell(r.guest_name ?? ''),
    csvCell(r.confirmation_code ?? ''),
    csvCell(r.check_in ?? r.date ?? ''),
    csvCell(r.check_out ?? ''),
    csvAmountCell(r.amount || 0),
    r.platform_fee ? csvAmountCell(r.platform_fee) : '""',
    r.payout_amount ? csvAmountCell(r.payout_amount) : '""',
    csvCell(excluded.has(r) ? 'No' : 'Yes'),
    csvAmountCell(excluded.has(r) ? 0 : r.payout_amount || r.amount || 0),
  ].join(','));
  return [header.map(h => csvCell(h)).join(','), ...body].join('\n');
}

// ---------------------------------------------------------------------------
// STR status
// ---------------------------------------------------------------------------

interface StrRow {
  property: Property;
  stay: ReturnType<typeof yearStay>;
  classification: ReturnType<typeof stayClassification>;
  summary: ReturnType<typeof participationSummary>;
  tests: ReturnType<typeof materialParticipationTests>;
  status: ReturnType<typeof loopholeStatus>;
}

function strStatusCsv(year: number, rows: StrRow[]): string {
  const header = [
    'Property', 'Property type', 'Tax year', 'Average stay (nights)', 'Bookings with nights', 'Stay classification',
    'Hours: you', 'Hours: spouse', 'Hours: you and spouse', 'Hours: top other person', '500-hour test', '100-hour test',
    'Materially participates', 'Verdict', 'Explanation',
  ];
  const body = rows.map(r => [
    csvCell(r.property.name),
    csvCell(getPropertyTypeLabel(r.property.property_type)),
    csvCell(year),
    r.stay.average == null ? '""' : csvAmountCell(r.stay.average),
    csvCell(r.stay.bookings),
    csvCell(r.classification.label),
    csvAmountCell(r.summary.self),
    csvAmountCell(r.summary.spouse),
    csvAmountCell(r.summary.host),
    csvCell(r.summary.topOther ? `${r.summary.topOther.name} (${r.summary.topOther.hours.toFixed(2)} h)` : ''),
    csvCell(r.tests.test1.status === 'met' ? 'Met' : 'Not met'),
    csvCell(r.tests.test3.status === 'met' ? 'Met' : 'Not met'),
    csvCell(r.tests.materiallyParticipates ? 'Yes' : 'No'),
    csvCell(r.status.label),
    csvCell(r.status.explanation),
  ].join(','));
  return [header.map(h => csvCell(h)).join(','), ...body].join('\n');
}

// ---------------------------------------------------------------------------
// Cover sheet and README
// ---------------------------------------------------------------------------

interface CoverRow {
  name: string;
  rents: number;
  deductions: number;
  depreciation: number;
  net: number;
}

function coverRows(summaries: PropertyTaxSummary[], revenueByProperty: Record<string, Array<{ payout_amount: number }>>): CoverRow[] {
  return summaries.map(s => {
    const rents = (revenueByProperty[s.property.id] ?? []).reduce((sum, r) => sum + r.payout_amount, 0);
    const depreciation = s.lineItems.find(l => l.line === 18)?.amount ?? 0;
    return { name: s.property.name, rents, deductions: s.totalDeductions, depreciation, net: rents - s.totalDeductions };
  });
}

function summaryHtml(args: {
  mileageLine?: string;
  year: number;
  generated: string;
  rows: CoverRow[];
  sections: SectionStatus[];
  openItems: OpenItem[];
  folder: string;
}): string {
  const { year, generated, rows, sections, openItems, mileageLine } = args;
  const total = rows.reduce((t, r) => ({
    rents: t.rents + r.rents, deductions: t.deductions + r.deductions, depreciation: t.depreciation + r.depreciation, net: t.net + r.net,
  }), { rents: 0, deductions: 0, depreciation: 0, net: 0 });
  const num = (n: number) => escapeHtml(money(n));
  const propertyRows = rows.map(r => `
        <tr><td>${escapeHtml(r.name)}</td><td class="right">${num(r.rents)}</td><td class="right">${num(r.deductions)}</td><td class="right">${num(r.depreciation)}</td><td class="right">${num(r.net)}</td></tr>`).join('');
  const sectionRows = sections.map(s => {
    const status = s.status === 'no_data' ? 'No data for this year' : s.status === 'ready' ? 'Ready' : plural(s.openItemCount, 'open item');
    const files = s.files.length > 0 ? s.files.map(f => escapeHtml(f)).join('<br>') : '<span class="sub">Not included</span>';
    return `
        <tr><td>${escapeHtml(s.label)}<br><span class="sub">${escapeHtml(s.holds)}</span></td><td>${escapeHtml(status)}</td><td>${files}</td></tr>`;
  }).join('');
  const items = openItems.length === 0
    ? '<p class="sub">No open items.</p>'
    : `<ul>${openItems.map(i => `<li><strong>${escapeHtml(SECTION_META[i.section].label)}:</strong> ${escapeHtml(i.message)}</li>`).join('')}</ul>`;
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>HostFi CPA package ${year}</title><style>
    body{font-family:-apple-system,BlinkMacSystemFont,'Helvetica Neue',Arial,sans-serif;padding:40px;color:#111827;font-size:12px;max-width:800px;margin:0 auto;line-height:1.5}
    h1{font-size:20px;margin-bottom:4px} h2{font-size:14px;margin:24px 0 8px;border-bottom:2px solid #0f766e;padding-bottom:4px}
    .sub{color:#6B7280;font-size:11px}
    table{width:100%;border-collapse:collapse;margin-bottom:8px}
    th{text-align:left;font-size:10px;text-transform:uppercase;letter-spacing:.04em;color:#6B7280;border-bottom:2px solid #e5e7eb;padding:6px 8px;background:#f9fafb}
    td{padding:6px 8px;border-bottom:1px solid #f3f4f6;vertical-align:top}
    .right{text-align:right;font-variant-numeric:tabular-nums}
    .total td{font-weight:700;border-top:2px solid #111827}
    li{margin:4px 0}
    .note{background:#FFFBEB;border:1px solid #FDE68A;border-radius:8px;padding:10px 14px;color:#92400E;font-size:11px;margin-top:24px}
    @media print{*{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
  </style></head><body>
    <h1>HostFi CPA package: tax year ${year}</h1>
    <p class="sub">Generated ${escapeHtml(generated)}. Folder ${escapeHtml(args.folder)}.</p>

    <h2>Schedule E by property</h2>
    <table>
      <thead><tr><th>Property</th><th class="right">Rents (line 3)</th><th class="right">Total deductions</th><th class="right">Depreciation (line 18)</th><th class="right">Net</th></tr></thead>
      <tbody>${propertyRows || '<tr><td colspan="5" class="sub">No Schedule E data for this year</td></tr>'}
        ${rows.length > 0 ? `<tr class="total"><td>Total</td><td class="right">${num(total.rents)}</td><td class="right">${num(total.deductions)}</td><td class="right">${num(total.depreciation)}</td><td class="right">${num(total.net)}</td></tr>` : ''}
      </tbody>
    </table>
    <p class="sub">Rents use the payout amount, or the gross amount when there is no payout. Deductions include line 18 depreciation.</p>${mileageLine ? `
    <p class="sub">${escapeHtml(mileageLine)}</p>` : ''}

    <h2>Contents</h2>
    <table>
      <thead><tr><th>Section</th><th>Status</th><th>Files</th></tr></thead>
      <tbody>${sectionRows}</tbody>
    </table>

    <h2>Open items</h2>
    ${items}

    <div class="note">${escapeHtml(CPA_NOTE)} HostFi output is guidance for your CPA to review. It is not a filed return.</div>
  </body></html>`;
}

function readmeText(args: {
  year: number;
  generated: string;
  folder: string;
  sections: SectionStatus[];
  openItems: OpenItem[];
  receipts?: CpaReceiptInclusion;
}): string {
  const { year, generated, folder, sections, openItems, receipts } = args;
  const lines: string[] = [];
  lines.push(`HostFi CPA package: tax year ${year}`);
  lines.push(`Generated ${generated}`);
  lines.push('');
  lines.push(`This folder (${folder}) holds what an accountant usually asks a short-term rental host for at year end: Schedule E by property, depreciation, 1099 reconciliation, occupancy tax, short-term rental status and full expense and revenue ledgers. Open summary.html first for a one-page cover sheet.`);
  lines.push('');
  lines.push('CONTENTS');
  lines.push('summary.html');
  lines.push('  Printable cover sheet: per-property totals, contents and open items.');
  for (const s of sections) {
    lines.push(`${s.folder}/`);
    lines.push(`  ${s.holds}.`);
    if (s.files.length === 0) lines.push(`  No data for ${year}, so no files were created for this folder.`);
    else for (const f of s.files) lines.push(`  - ${f}`);
  }
  lines.push('');
  lines.push('OPEN ITEMS');
  if (openItems.length === 0) {
    lines.push('None. HostFi found nothing it could flag in the data it has.');
  } else {
    openItems.forEach((item, i) => lines.push(`${i + 1}. [${SECTION_META[item.section].label}] ${item.message}`));
  }
  lines.push('');
  lines.push('RECEIPTS');
  const included = receipts ? Object.keys(receipts.zipPaths).length : 0;
  if (included > 0) {
    lines.push(`receipts/ holds ${plural(included, 'receipt file')} attached to ${year} expenses, in one folder per property and named <date>_<vendor>_<amount>. ledgers/expenses-${year}.csv shows the path of each one in its Receipt column.`);
  } else {
    lines.push(`No receipt files are in this package. Receipt files attached to expenses in HostFi are saved in a receipts/ folder here. ledgers/expenses-${year}.csv has a Receipt column (blank when none is saved).`);
  }
  lines.push(`Expenses of ${money(RECEIPT_REQUIRED_AMOUNT)} or more with no receipt are flagged "Yes" in the Receipt missing column.`);
  if (receipts?.capHit) {
    lines.push(`SIZE LIMIT REACHED: receipt files in one package are capped at ${Math.round(receipts.capBytes / (1024 * 1024))} MB. ${plural(receipts.skippedForSizeCount, 'receipt')} left out; the ledger marks them "attached in HostFi (not in this ZIP)". Download them from the Expenses page in HostFi or build a package for a shorter period.`);
  }
  if (receipts && receipts.failedCount > 0) {
    lines.push(`${plural(receipts.failedCount, 'receipt file')} could not be downloaded when this package was built and ${receipts.failedCount === 1 ? 'is' : 'are'} marked "attached in HostFi (not in this ZIP)" in the ledger. Build the package again to retry.`);
  }
  lines.push('');
  lines.push('NOTE');
  lines.push(`${CPA_NOTE} Everything here comes from the data entered in HostFi, including figures typed by the account holder (1099-K gross, occupancy tax rates, W-9 flags). HostFi output is guidance and should be reviewed by your CPA before anything is filed.`);
  return lines.join('\n') + '\n';
}

// ---------------------------------------------------------------------------
// Build
// ---------------------------------------------------------------------------

export function buildCpaPackage(input: CpaPackageInput): CpaPackage {
  const { year, properties, expenses, revenue, assets, conventions } = input;
  const yearKey = String(year);
  const folder = cpaPackageFolder(year);
  const generatedAt = input.generatedAt ?? new Date();
  const generated = generatedAt.toISOString().slice(0, 10);
  const cadence: FilingCadence = input.occupancyCadence ?? 'quarterly';
  const propertyNames = Object.fromEntries(properties.map(p => [p.id, p.name]));

  const files: Record<SectionId, Array<{ rel: string; content: string }>> = {
    'schedule-e': [], 'depreciation': [], '1099-k': [], '1099-nec': [], 'occupancy-tax': [], 'str-tracker': [], 'ledgers': [],
  };
  const openItems: OpenItem[] = [];
  const addItem = (section: SectionId, id: string, message: string, href?: string) =>
    openItems.push({ id, section, message, href: href ?? SECTION_META[section].href });

  // Schedule E. Properties with rents but no expenses still belong on the return.
  const trips = input.mileage ?? [];
  const schedule = buildScheduleESummaries({ properties, expenses, revenue, assets, conventions, trips, year });
  const summaries = [
    ...schedule.propertySummaries,
    ...schedule.emptyProperties.filter(s => (schedule.revenueByProperty[s.property.id] ?? []).length > 0),
  ].sort((a, b) => properties.indexOf(a.property) - properties.indexOf(b.property));
  if (summaries.length > 0) {
    files['schedule-e'].push(
      { rel: `schedule-e/schedule-e-${year}.csv`, content: generateScheduleECSV(summaries, yearKey, schedule.revenueByProperty) },
      { rel: `schedule-e/schedule-e-${year}.html`, content: generateScheduleEHTML(summaries, yearKey, schedule.revenueByProperty) },
      { rel: `schedule-e/schedule-e-${year}.txf`, content: generateTXF(summaries, yearKey, schedule.revenueByProperty) },
    );
  }
  const yearTrips = tripsInYear(trips, year);
  if (yearTrips.length > 0) {
    files['schedule-e'].push({ rel: `schedule-e/mileage-log-${year}.csv`, content: mileageCsv(yearTrips, propertyNames, year) });
  }
  if (schedule.mileage.unassigned.trips > 0) {
    addItem('schedule-e', 'mileage-unassigned', `${plural(schedule.mileage.unassigned.trips, 'mileage trip')} (${schedule.mileage.unassigned.miles.toLocaleString('en-US', { maximumFractionDigits: 1 })} miles) in ${year} ${schedule.mileage.unassigned.trips === 1 ? 'has' : 'have'} no property, so ${schedule.mileage.unassigned.trips === 1 ? 'it is' : 'they are'} not deducted.`, '/dashboard/mileage');
  }
  const mileageDeducted = summaries.reduce((sum, s) => sum + (schedule.mileage.byProperty[s.property.id]?.deduction ?? 0), 0);
  if (mileageDeducted > 0 && schedule.mileage.rate.estimated) {
    addItem('schedule-e', 'mileage-rate-estimated', estimatedRateMessage(schedule.mileage.rate), '/dashboard/mileage');
  }
  let mileageLine: string | undefined;
  if (mileageDeducted > 0) {
    const miles = summaries.reduce((sum, s) => sum + (schedule.mileage.byProperty[s.property.id]?.miles ?? 0), 0);
    mileageLine = `Line 6 includes ${money(mileageDeducted)} of standard mileage (${miles.toLocaleString('en-US', { maximumFractionDigits: 1 })} miles at ${formatYearMileageRate(schedule.mileage.rate)}). ${STANDARD_RATE_NOTE}`;
  }
  for (const property of properties) {
    const info = schedule.excludedDeposits[property.id];
    if (info) addItem('schedule-e', `excluded-deposits-${property.id}`, excludedDepositsMessage(property.name, year, info), '/dashboard/revenue');
  }
  const needsAsset = needsAssetSummary(summaries);
  if (needsAsset) addItem('schedule-e', 'needs-asset', needsAsset.message, '/dashboard/tax');
  for (const s of summariesMissingMortgageInterest(summaries)) {
    addItem('schedule-e', `mortgage-interest-${s.property.id}`, missingMortgageInterestMessage(s), '/dashboard/expenses');
  }

  // Depreciation
  if (buildWorksheetLines(assets, propertyNames, year, conventions).length > 0) {
    files.depreciation.push(
      { rel: `depreciation/depreciation-${year}.csv`, content: depreciationCsv(assets, propertyNames, year, conventions) },
      { rel: `depreciation/form-4562-worksheet-${year}.html`, content: form4562Html(assets, propertyNames, year, schedule.depreciationYear.warnings, conventions) },
    );
  }
  schedule.depreciationYear.warnings.forEach((message, i) => addItem('depreciation', `depreciation-warning-${i}`, message));

  // 1099-K
  const platformRows = reconcilePlatforms(
    revenue.map(row => ({
      platform: row.platform || 'other',
      date: row.check_in || row.date || '',
      amount: row.amount || 0,
      platformFee: row.platform_fee ?? null,
      notes: row.notes,
      source: row.source,
    })),
    year,
    input.reconciliations
  );
  if (platformRows.length > 0) {
    files['1099-k'].push({ rel: `1099-k/1099-k-reconciliation-${year}.csv`, content: reconciliationCsv(platformRows) });
  }
  for (const row of platformRows) {
    if (row.formVsBookings != null && Math.abs(row.formVsBookings) >= 0.01) {
      const direction = row.formVsBookings > 0 ? 'more' : 'less';
      addItem('1099-k', `1099k-${row.platform}`, `The ${platformLabel(row.platform)} 1099-K gross is ${money(Math.abs(row.formVsBookings))} ${direction} than the bookings recorded in HostFi. Find out why before filing.`);
    }
  }

  // 1099-NEC
  const rollup = rollupVendors(
    expenses.map(e => ({ vendor: e.vendor, amount: e.amount, date: e.date, status: e.status, paidAt: e.paid_at, category: e.category })),
    input.vendorProfiles,
    year
  );
  if (rollup.rows.length > 0) {
    files['1099-nec'].push({ rel: `1099-nec/1099-nec-${year}.csv`, content: necRollupCsv(rollup) });
  }
  const noW9 = rollup.rows.filter(r => r.atOrOverThreshold === true && !r.w9OnFile);
  if (noW9.length > 0 && rollup.threshold.amount != null) {
    addItem('1099-nec', 'nec-no-w9', `${plural(noW9.length, 'vendor')} paid ${money(rollup.threshold.amount)} or more in ${year} ${noW9.length === 1 ? 'has' : 'have'} no W-9 on file: ${noW9.map(r => r.vendorName).join(', ')}.`);
  }

  // Occupancy tax
  const occupancyRows = buildOccupancyLedger(
    properties.map(p => ({ id: p.id, name: p.name })),
    revenue.map(row => ({
      propertyId: row.property_id,
      date: row.date || '',
      checkIn: row.check_in,
      checkOut: row.check_out,
      nights: row.nights,
      amount: row.amount || 0,
      notes: row.notes,
    })),
    input.occupancyRates,
    input.occupancyRemittances,
    year,
    cadence
  );
  if (occupancyRows.length > 0) {
    files['occupancy-tax'].push({ rel: `occupancy-tax/occupancy-tax-${year}.csv`, content: occupancyLedgerCsv(occupancyRows) });
  }
  const noRate = new Map(occupancyRows.filter(r => r.ratePercent == null).map(r => [r.propertyId, r.propertyName]));
  for (const [propertyId, name] of noRate) {
    addItem('occupancy-tax', `occupancy-rate-${propertyId}`, `No occupancy tax rate is entered for ${name}, so the tax owed for ${year} is not calculated.`);
  }
  const unremitted = occupancyRows.filter(r => r.collectedByPlatform > r.remittedByPlatform);
  if (unremitted.length > 0) {
    addItem('occupancy-tax', 'occupancy-unremitted', `${plural(unremitted.length, 'period')} in ${year} ${unremitted.length === 1 ? 'has' : 'have'} occupancy tax collected by a platform that is not marked as remitted: ${unremitted.map(r => `${r.propertyName}, ${r.periodLabel}`).join('; ')}.`);
  }

  // STR tracker
  const yearEntries = input.participation.filter(e => e.work_date.startsWith(`${yearKey}-`));
  const strRows: StrRow[] = properties
    .filter(p => p.property_type !== 'primary')
    .map(property => {
      const stay = yearStay(
        revenue
          .filter(r => r.property_id === property.id)
          .map(r => ({ nights: r.nights, check_in: r.check_in, check_out: r.check_out, payout_date: r.payout_date, date: r.date })),
        year
      );
      const classification = stayClassification(stay.average);
      const summary = participationSummary(input.participation, property.id, year);
      const tests = materialParticipationTests(summary);
      return { property, stay, classification, summary, tests, status: loopholeStatus(classification, tests) };
    });
  if (yearEntries.length > 0) {
    files['str-tracker'].push({ rel: `str-tracker/participation-hours-${year}.csv`, content: participationCsv(yearEntries, propertyNames) });
  }
  if (strRows.some(r => r.classification.kind !== 'unknown' || r.summary.entries > 0)) {
    files['str-tracker'].push({ rel: `str-tracker/str-status-${year}.csv`, content: strStatusCsv(year, strRows) });
  }
  for (const r of strRows) {
    // Only properties with activity this year: an idle property has nothing to classify.
    const active = revenue.some(x => x.property_id === r.property.id && isRevenueInYear(x, year))
      || expenses.some(x => x.property_id === r.property.id && x.date.startsWith(yearKey));
    if (r.status.verdict === 'unknown' && r.property.property_type === 'str' && active) {
      addItem('str-tracker', `str-unknown-${r.property.id}`, `${r.property.name} has no bookings with nights for ${year}, so its short-term rental status is unknown.`);
    } else if (r.classification.kind === 'short_stay' && r.summary.entries === 0) {
      addItem('str-tracker', `str-no-hours-${r.property.id}`, `${r.property.name} averages 7 nights or less but no hours are logged for ${year}. Without hours it cannot show material participation.`);
    }
  }

  // Ledgers
  const linked = new Set(assets.map(a => a.expense_id).filter((id): id is string => !!id));
  const typeOf = new Map(properties.map(p => [p.id, p.property_type]));
  const yearExpenses = expenses.filter(e => e.date.startsWith(yearKey));
  if (yearExpenses.length > 0) {
    files.ledgers.push({ rel: `ledgers/expenses-${year}.csv`, content: expensesLedgerCsv(year, expenses, properties, linked, input.receipts?.zipPaths ?? {}) });
  }
  if (revenue.some(r => isRevenueInYear(r, year))) {
    files.ledgers.push({ rel: `ledgers/revenue-${year}.csv`, content: revenueLedgerCsv(year, revenue, properties) });
  }
  const missingReceipts = yearExpenses.filter(e => needsReceipt(e, typeOf.get(e.property_id) ?? null));
  if (missingReceipts.length > 0) {
    const total = missingReceipts.reduce((sum, e) => sum + e.amount, 0);
    addItem('ledgers', 'missing-receipts', `${plural(missingReceipts.length, 'expense')} of ${money(RECEIPT_REQUIRED_AMOUNT)} or more (${money(total)} in total) ${missingReceipts.length === 1 ? 'has' : 'have'} no receipt attached. Attach a photo or PDF on the expense, or keep the paper or email receipt for your CPA.`);
  }
  const rc = input.receipts;
  if (rc && (rc.capHit || rc.failedCount > 0)) {
    const left = rc.skippedForSizeCount + rc.failedCount;
    addItem('ledgers', 'receipts-not-in-zip', `${plural(left, 'receipt file')} ${left === 1 ? 'was' : 'were'} not put in the ZIP${rc.capHit ? ` (size limit of ${Math.round(rc.capBytes / (1024 * 1024))} MB reached)` : ''}. The ledger marks ${left === 1 ? 'it' : 'them'} as attached in HostFi only.`, '/dashboard/expenses');
  }

  const sections: SectionStatus[] = SECTION_ORDER.map(id => {
    const meta = SECTION_META[id];
    const sectionFiles = files[id].map(f => f.rel);
    const count = openItems.filter(i => i.section === id).length;
    return {
      id,
      label: meta.label,
      href: meta.href,
      folder: meta.folder,
      holds: meta.holds,
      files: sectionFiles,
      openItemCount: count,
      status: sectionFiles.length === 0 ? 'no_data' : count > 0 ? 'open_items' : 'ready',
    };
  });
  // An open item can exist even when the section has no files (e.g. a depreciation warning). Keep it visible.
  for (const s of sections) if (s.files.length === 0 && s.openItemCount > 0) s.status = 'open_items';

  const out: CpaFile[] = [
    { path: `${folder}/README.txt`, content: readmeText({ year, generated, folder, sections, openItems, receipts: input.receipts }) },
    {
      path: `${folder}/summary.html`,
      content: summaryHtml({ year, generated, rows: coverRows(summaries, schedule.revenueByProperty), sections, openItems, folder, mileageLine }),
    },
  ];
  for (const id of SECTION_ORDER) for (const f of files[id]) out.push({ path: `${folder}/${f.rel}`, content: f.content });

  return { folder, zipName: `${folder}.zip`, files: out, sections, openItems };
}
