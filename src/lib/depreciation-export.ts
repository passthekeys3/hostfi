/**
 * Form 4562-style worksheet and CSV for one tax year. This is a worksheet to
 * hand to a preparer, not a filed form.
 */
import { escapeHtml } from './escape-html';
import {
  ASSET_CLASS_LABELS,
  bonusAvailable,
  bonusPercentFor,
  conventionFor,
  type AppliedConvention,
  type ConventionElections,
  depreciableBasis,
  depreciationForYear,
  methodFor,
  parseYMD,
  scheduleForAsset,
  type ScheduleAsset,
  type ScheduleRow,
} from './depreciation';
import type { DepreciationAsset } from './types';

export interface WorksheetLine {
  asset: DepreciationAsset;
  propertyName: string;
  basis: number;
  convention: AppliedConvention;
  method: '200DB' | '150DB' | 'SL';
  row: ScheduleRow | null;
  /** Accumulated depreciation through the year (also for assets with no row this year). */
  accumulated: number;
  placedThisYear: boolean;
}

export function buildWorksheetLines(
  assets: DepreciationAsset[],
  propertyNames: Record<string, string>,
  year: number,
  elections?: ConventionElections
): WorksheetLine[] {
  const result = depreciationForYear(assets as ScheduleAsset[], year, elections);
  return assets
    .filter(a => {
      const placed = parseYMD(a.placed_in_service);
      return placed !== null && placed.year <= year;
    })
    .map(asset => ({
      asset,
      propertyName: propertyNames[asset.property_id] ?? 'Unknown property',
      basis: depreciableBasis(asset),
      convention: conventionFor(asset.recovery_years, asset.placed_in_service, elections),
      method: methodFor(asset.recovery_years),
      row: result.byAsset[asset.id] ?? null,
      accumulated: scheduleForAsset(asset, elections).filter(r => r.year <= year).pop()?.accumulated ?? 0,
      placedThisYear: parseYMD(asset.placed_in_service)?.year === year,
    }))
    .sort((a, b) => a.propertyName.localeCompare(b.propertyName) || a.asset.placed_in_service.localeCompare(b.asset.placed_in_service));
}

/** Quote a CSV value; neutralize leading formula characters in free text. */
export function csvCell(value: string | number | null): string {
  if (value == null) return '';
  let text = String(value);
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

/** Quote a number as text with 2 decimals. Not formula-guarded, so negative amounts stay numeric. */
export function csvAmountCell(value: number | null): string {
  return value == null ? '""' : `"${value.toFixed(2)}"`;
}

const money = (n: number) => n.toFixed(2);

export function depreciationCsv(
  assets: DepreciationAsset[],
  propertyNames: Record<string, string>,
  year: number,
  elections?: ConventionElections
): string {
  const header = [
    'Property', 'Description', 'Asset class', 'Date placed in service', 'Basis for depreciation',
    'Recovery period (years)', 'Convention', 'Method', 'Bonus depreciation taken', 'Bonus amount',
    `Regular depreciation ${year}`, `Deduction ${year}`, `Accumulated through ${year}`, 'Disposed on',
  ];
  const lines = buildWorksheetLines(assets, propertyNames, year, elections);
  const body = lines.map(l => {
    const bonusTaken = l.asset.bonus && bonusAvailable(l.asset.recovery_years, l.asset.placed_in_service);
    return [
      l.propertyName,
      l.asset.name,
      ASSET_CLASS_LABELS[l.asset.asset_class],
      l.asset.placed_in_service,
      money(l.basis),
      l.asset.recovery_years,
      l.convention,
      l.method,
      bonusTaken ? `Yes (${bonusPercentFor(l.asset.placed_in_service)}%)` : 'No',
      money(l.row?.bonus ?? 0),
      money(l.row?.regular ?? 0),
      money(l.row?.total ?? 0),
      money(l.accumulated),
      l.asset.disposed_on ?? '',
    ].map(csvCell).join(',');
  });
  const total = lines.reduce((sum, l) => sum + Math.round((l.row?.total ?? 0) * 100), 0) / 100;
  body.push([
    'Total', '', '', '', '', '', '', '', '', '', '', money(total), '', '',
  ].map(csvCell).join(','));
  return [header.map(csvCell).join(','), ...body].join('\n');
}

/** Legend for the convention column. Explains MQ only when some asset uses it. */
function conventionNote(lines: WorksheetLine[], year: number): string {
  const base = 'HY = half-year convention. MM = mid-month convention (27.5 and 39-year real property, straight line). 200DB and 150DB are declining balance switching to straight line, per the IRS GDS tables.';
  const mqYears = [...new Set(lines.filter(l => l.convention === 'MQ').map(l => parseYMD(l.asset.placed_in_service)?.year ?? year))].sort((a, b) => a - b);
  if (mqYears.length === 0) return base;
  return `${base} MQ = mid-quarter convention, elected for 5/7/15-year property placed in service in ${mqYears.join(', ')}: the first-year deduction depends on the quarter placed in service (Q1 3.5/4, Q2 2.5/4, Q3 1.5/4, Q4 0.5/4 of a full year). The 40% test counts all of the taxpayer's business property, so confirm the election with your CPA.`;
}

function classification(years: number): string {
  return `${years}-year property`;
}

function monthYear(date: string): string {
  const d = parseYMD(date);
  return d ? `${String(d.month).padStart(2, '0')}/${d.year}` : date;
}

export function form4562Html(
  assets: DepreciationAsset[],
  propertyNames: Record<string, string>,
  year: number,
  warnings: string[] = [],
  elections?: ConventionElections
): string {
  const lines = buildWorksheetLines(assets, propertyNames, year, elections);
  const sum = (items: WorksheetLine[], pick: (l: WorksheetLine) => number) =>
    items.reduce((s, l) => s + Math.round(pick(l) * 100), 0) / 100;

  const current = lines.filter(l => l.placedThisYear);
  const prior = lines.filter(l => !l.placedThisYear && l.row && l.row.total !== 0);
  const bonusTotal = sum(lines, l => l.row?.bonus ?? 0);
  const priorTotal = sum(prior, l => l.row?.total ?? 0);
  const currentRegular = sum(current, l => l.row?.regular ?? 0);
  const grandTotal = sum(lines, l => l.row?.total ?? 0);

  const currentRows = current.map(l => `
        <tr>
          <td>${escapeHtml(l.propertyName)}</td>
          <td>${escapeHtml(l.asset.name)}<br><span class="sub">${escapeHtml(classification(l.asset.recovery_years))}</span></td>
          <td>${monthYear(l.asset.placed_in_service)}</td>
          <td class="right">${money(l.basis)}</td>
          <td class="right">${l.asset.recovery_years} yrs</td>
          <td>${l.convention}</td>
          <td>${l.method}</td>
          <td class="right">${money(l.row?.regular ?? 0)}</td>
          <td class="right">${money(l.row?.bonus ?? 0)}</td>
        </tr>`).join('');

  const priorRows = prior.map(l => `
        <tr>
          <td>${escapeHtml(l.propertyName)}</td>
          <td>${escapeHtml(l.asset.name)}<br><span class="sub">${escapeHtml(classification(l.asset.recovery_years))}</span></td>
          <td>${monthYear(l.asset.placed_in_service)}</td>
          <td class="right">${money(l.basis)}</td>
          <td class="right">${l.asset.recovery_years} yrs</td>
          <td>${l.convention}</td>
          <td>${l.method}</td>
          <td class="right">${money(l.row?.total ?? 0)}</td>
        </tr>`).join('');

  const note = (text: string) => `<p class="note">${escapeHtml(text)}</p>`;

  return `<!DOCTYPE html><html><head><title>Depreciation worksheet ${year}</title><style>
    body{font-family:-apple-system,BlinkMacSystemFont,sans-serif;padding:40px;color:#111;font-size:12px}
    h1{font-size:20px;margin-bottom:4px} h2{font-size:14px;margin:24px 0 8px;border-bottom:2px solid #0f766e;padding-bottom:4px}
    .sub{color:#666;font-size:11px}
    table{width:100%;border-collapse:collapse;margin-bottom:8px}
    th{text-align:left;font-size:10px;text-transform:uppercase;letter-spacing:.04em;color:#555;border-bottom:2px solid #e5e7eb;padding:6px 8px;background:#f9fafb}
    td{padding:6px 8px;border-bottom:1px solid #f3f4f6;vertical-align:top}
    .right{text-align:right;font-variant-numeric:tabular-nums}
    .total td{font-weight:700;border-top:2px solid #111}
    .note{font-size:11px;color:#444;max-width:720px;margin:6px 0}
    .warn{background:#fffbeb;border:1px solid #fde68a;border-radius:6px;padding:8px 12px;color:#92400e;margin:6px 0}
    .footer{margin-top:28px;font-size:10px;color:#666}
    @media print{*{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
  </style></head><body>
    <h1>Depreciation and amortization worksheet (Form 4562 style)</h1>
    <p class="sub">Tax year ${year}. Generated from HostFi depreciation schedules. Rental real estate, Schedule E line 18.</p>
    ${warnings.map(w => `<div class="warn">${escapeHtml(w)}</div>`).join('')}

    <h2>Part II — Special depreciation allowance (line 14)</h2>
    <table><tbody>
      <tr class="total"><td>Special (bonus) depreciation for property placed in service in ${year}</td><td class="right">${money(bonusTotal)}</td></tr>
    </tbody></table>
    ${note('Bonus depreciation is taken in the year the property is placed in service. It is off unless you choose it for an asset. The bonus percentage depends on the acquisition date; HostFi uses the placed-in-service date as a proxy.')}

    <h2>Part III — MACRS depreciation (GDS)</h2>
    <p class="sub">Section A — Assets placed in service before ${year} (line 17)</p>
    <table>
      <thead><tr><th>Property</th><th>Description</th><th>Placed in service</th><th class="right">Basis</th><th class="right">Recovery period</th><th>Conv.</th><th>Method</th><th class="right">Deduction</th></tr></thead>
      <tbody>${priorRows || '<tr><td colspan="8" class="sub">None</td></tr>'}
        <tr class="total"><td colspan="7">Total, assets placed in service before ${year}</td><td class="right">${money(priorTotal)}</td></tr>
      </tbody>
    </table>

    <p class="sub">Section B — Assets placed in service during ${year}</p>
    <table>
      <thead><tr><th>Property</th><th>Description</th><th>Month/year</th><th class="right">Basis</th><th class="right">Recovery period</th><th>Conv.</th><th>Method</th><th class="right">Depreciation</th><th class="right">Bonus</th></tr></thead>
      <tbody>${currentRows || '<tr><td colspan="9" class="sub">None</td></tr>'}
        <tr class="total"><td colspan="7">Total, assets placed in service in ${year}</td><td class="right">${money(currentRegular)}</td><td class="right">${money(bonusTotal)}</td></tr>
      </tbody>
    </table>
    ${note(conventionNote(lines, year))}

    <h2>Total depreciation (line 22 / Schedule E line 18)</h2>
    <table><tbody>
      <tr class="total"><td>Total depreciation for ${year}</td><td class="right">${money(grandTotal)}</td></tr>
    </tbody></table>

    <p class="footer">HostFi is not tax advice and this worksheet is not a filed Form 4562. Confirm recovery periods, conventions and bonus depreciation with your CPA.</p>
  </body></html>`;
}
