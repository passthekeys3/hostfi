"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, ChevronDown, Download, MinusCircle } from "lucide-react";
import { UpgradeGate } from "@/components/upgrade-gate";
import { PageHeader } from "@/components/page-header";
import { useDashboardData } from "@/hooks/useDashboardData";
import { useDepreciationAssets } from "@/hooks/useDepreciationAssets";
import { useParticipationHours } from "@/hooks/useParticipationHours";
import { useMileageTrips } from "@/hooks/useMileageTrips";
import { usePlan } from "@/hooks/usePlan";
import { buildCpaPackage, cpaPackageFolder, type SectionStatus } from "@/lib/cpa-package";
import { canAccessFeature } from "@/lib/feature-gates";
import { isRevenueInYear } from "@/lib/schedule-e";
import { downloadFile } from "@/lib/tax-export";
import { FEATURE_UNAVAILABLE } from "@/lib/user-messages";
import { createZip, type ZipFile } from "@/lib/zip";
import { collectReceiptFiles, planReceiptFiles, receiptInclusion, type CpaReceiptInclusion } from "@/lib/receipt-bundle";
import { fetchReceiptBytes } from "@/lib/receipt-storage";
import type { FilingCadence, OccupancyRate, OccupancyRemittance } from "@/lib/occupancy-tax";
import type { UserReconciliationInputs } from "@/lib/payout-reconciliation";
import type { VendorTaxProfile } from "@/lib/nec-1099";
import { mergeReceivedW9 } from "@/lib/w9";
import { cn } from "@/lib/utils";

const SELECT_CLASS = "px-3 py-2 text-sm border border-gray-200 rounded-lg bg-white min-h-[44px]";

interface ExtraData {
  profiles: VendorTaxProfile[];
  rates: OccupancyRate[];
  remittances: OccupancyRemittance[];
}

function StatusBadge({ section }: { section: SectionStatus }) {
  if (section.status === "no_data") {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-gray-500">
        <MinusCircle className="w-4 h-4" aria-hidden="true" /> No data
      </span>
    );
  }
  if (section.status === "open_items") {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700">
        <AlertTriangle className="w-4 h-4" aria-hidden="true" />
        {section.openItemCount} open {section.openItemCount === 1 ? "item" : "items"}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-teal-700">
      <CheckCircle2 className="w-4 h-4" aria-hidden="true" /> Ready
    </span>
  );
}

function CpaPackageContent() {
  const { properties, expenses, revenue, loading: dataLoading } = useDashboardData();
  const { assets, conventions, loading: assetsLoading, error: assetsError } = useDepreciationAssets();
  const { entries, loading: hoursLoading, error: hoursError } = useParticipationHours();
  const { trips: mileageTrips, loading: mileageLoading, error: mileageError } = useMileageTrips();
  const { plan, loading: planLoading } = usePlan();

  const currentYear = new Date().getFullYear();
  const [pickedYear, setPickedYear] = useState<number | null>(null);
  const [cadence, setCadence] = useState<FilingCadence>("quarterly");
  const [extra, setExtra] = useState<ExtraData | null>(null);
  const [extraError, setExtraError] = useState<string | null>(null);
  const [reconciliations, setReconciliations] = useState<Record<string, UserReconciliationInputs> | null>(null);
  const [reconciliationYear, setReconciliationYear] = useState<number | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [downloadStatus, setDownloadStatus] = useState<string | null>(null);

  const years = useMemo(() => {
    const found = new Set<number>([currentYear]);
    for (const e of expenses) if (e.date) found.add(Number(e.date.slice(0, 4)));
    for (const r of revenue) {
      const date = r.check_in || r.payout_date || r.date;
      if (date) found.add(Number(date.slice(0, 4)));
    }
    for (const e of entries) found.add(Number(e.work_date.slice(0, 4)));
    return [...found].filter(y => Number.isInteger(y) && y > 1900).sort((a, b) => b - a);
  }, [expenses, revenue, entries, currentYear]);

  // Default to the last completed tax year when it has data, else the current year.
  const defaultYear = useMemo(() => {
    const last = currentYear - 1;
    const hasData = expenses.some(e => e.date?.startsWith(String(last))) || revenue.some(r => isRevenueInYear(r, last));
    return hasData ? last : currentYear;
  }, [expenses, revenue, currentYear]);
  const year = pickedYear ?? defaultYear;

  // Tables the NEC and occupancy tax pages read. Same columns, same client.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { createClient } = await import("@/lib/supabase/client");
      const supabase = createClient();
      if (!supabase) {
        if (!cancelled) setExtra({ profiles: [], rates: [], remittances: [] });
        return;
      }
      const [profileResult, w9Result, rateResult, remittanceResult] = await Promise.all([
        supabase.from("vendor_tax_profiles").select("vendor_key, w9_on_file, tin_last4"),
        supabase.from("vendor_w9_requests").select("vendor_key, status").eq("status", "received"),
        supabase.from("occupancy_tax_rates").select("property_id, jurisdiction, rate_percent"),
        supabase.from("occupancy_tax_remittances").select("property_id, period_start, cadence, collected_by_platform, remitted_by_platform, remitted_by_host"),
      ]);
      if (cancelled) return;
      const failed = profileResult.error || w9Result.error || rateResult.error || remittanceResult.error;
      if (failed) {
        console.error("CPA package tables are missing:", failed);
        setExtraError(FEATURE_UNAVAILABLE);
        return;
      }
      setExtra({
        profiles: mergeReceivedW9(
          (profileResult.data || []).map(row => ({
            vendorKey: row.vendor_key as string,
            w9OnFile: Boolean(row.w9_on_file),
            tinLast4: (row.tin_last4 as string | null) || null,
          })),
          (w9Result.data || []).map(row => ({ vendor_key: row.vendor_key as string, status: row.status as string }))
        ),
        rates: (rateResult.data || []).map(row => ({
          propertyId: row.property_id as string,
          jurisdiction: (row.jurisdiction as string) || "",
          ratePercent: Number(row.rate_percent),
        })),
        remittances: (remittanceResult.data || []).map(row => ({
          propertyId: row.property_id as string,
          periodStart: String(row.period_start).slice(0, 10),
          cadence: row.cadence as FilingCadence,
          collectedByPlatform: Number(row.collected_by_platform) || 0,
          remittedByPlatform: Number(row.remitted_by_platform) || 0,
          remittedByHost: Number(row.remitted_by_host) || 0,
        })),
      });
    })();
    return () => { cancelled = true; };
  }, []);

  // 1099-K figures are stored per tax year.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { createClient } = await import("@/lib/supabase/client");
      const supabase = createClient();
      if (!supabase) {
        if (!cancelled) { setReconciliations({}); setReconciliationYear(year); }
        return;
      }
      const { data, error } = await supabase
        .from("tax_reconciliations")
        .select("platform, form_1099k_gross, occupancy_tax, adjustments")
        .eq("tax_year", year);
      if (cancelled) return;
      if (error) {
        console.error("tax_reconciliations is missing:", error);
        setExtraError(FEATURE_UNAVAILABLE);
        return;
      }
      const next: Record<string, UserReconciliationInputs> = {};
      for (const row of data || []) {
        next[row.platform] = {
          form1099kGross: row.form_1099k_gross == null ? null : Number(row.form_1099k_gross),
          occupancyTax: Number(row.occupancy_tax) || 0,
          adjustments: Number(row.adjustments) || 0,
        };
      }
      setReconciliations(next);
      setReconciliationYear(year);
    })();
    return () => { cancelled = true; };
  }, [year]);

  const loading = dataLoading || assetsLoading || hoursLoading || mileageLoading || planLoading
    || (!extra && !extraError) || reconciliationYear !== year;
  const loadError = assetsError || hoursError || mileageError || extraError;

  const packageInput = useMemo(() => {
    if (loading || !extra || !reconciliations) return null;
    return {
      year,
      properties,
      expenses,
      revenue,
      assets,
      conventions,
      participation: entries,
      mileage: mileageTrips,
      reconciliations,
      vendorProfiles: extra.profiles,
      occupancyRates: extra.rates,
      occupancyRemittances: extra.remittances,
      occupancyCadence: cadence,
    };
  }, [loading, extra, reconciliations, year, properties, expenses, revenue, assets, conventions, entries, mileageTrips, cadence]);

  const pkg = useMemo(() => (packageInput ? buildCpaPackage(packageInput) : null), [packageInput]);

  const allowed = canAccessFeature(plan, "cpa-package");
  const canDownload = !!pkg && !loadError && allowed;

  const handleDownload = async () => {
    if (!packageInput || downloadStatus) return;
    setDownloadError(null);
    try {
      // Receipt files come down through short-lived signed URLs, up to the size cap.
      const plan = planReceiptFiles(expenses, properties, year);
      let receiptFiles: ZipFile[] = [];
      let receipts: CpaReceiptInclusion | undefined;
      if (plan.length > 0) {
        const { createClient } = await import("@/lib/supabase/client");
        const supabase = createClient();
        if (!supabase) throw new Error("Database not configured.");
        setDownloadStatus(`Downloading receipts (0 of ${plan.length})…`);
        const collected = await collectReceiptFiles(plan, {
          download: path => fetchReceiptBytes(supabase, path),
          onProgress: (done, total) => setDownloadStatus(`Downloading receipts (${done} of ${total})…`),
        });
        receipts = receiptInclusion(collected);
        receiptFiles = collected.files.map(f => ({ path: `${cpaPackageFolder(year)}/${f.plan.zipPath}`, content: f.data }));
      }
      const built = buildCpaPackage({ ...packageInput, receipts });
      const zip = createZip(
        [...built.files.map(f => ({ path: f.path, content: f.content })), ...receiptFiles],
        new Date()
      );
      downloadFile(zip, built.zipName, "application/zip");
    } catch (error) {
      console.error("Could not build the CPA package:", error);
      setDownloadError("Could not build the ZIP. Reload the page and try again.");
    } finally {
      setDownloadStatus(null);
    }
  };

  return (
    <div className="space-y-6 sm:space-y-8">
      <PageHeader
        title="CPA package"
        subtitle="One ZIP with everything your accountant needs for a tax year."
        actions={
          <>
            <label htmlFor="cpa-year" className="text-sm text-gray-600">Tax year</label>
            <div className="relative">
              <select
                id="cpa-year"
                value={year}
                onChange={e => setPickedYear(Number(e.target.value))}
                className={cn(SELECT_CLASS, "appearance-none pr-9")}
              >
                {years.map(y => <option key={y} value={y}>{y}</option>)}
              </select>
              <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-500 pointer-events-none" aria-hidden="true" />
            </div>
          </>
        }
      />

      {loadError && (
        <div role="alert" className="rounded-xl bg-rose-50 border border-rose-200 p-4 text-sm text-rose-800">
          {loadError} The package could not be built because some of your data did not load. Reload the page to try again.
        </div>
      )}

      <div className="bg-white border border-gray-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1 min-w-0">
          <p className="text-sm font-medium text-gray-900">hostfi-cpa-package-{year}.zip</p>
          <p className="text-sm text-gray-500">
            A cover sheet, Schedule E, depreciation, 1099 worksheets, occupancy tax, STR hours, full expense and revenue ledgers and the receipt files you attached to expenses (up to 200 MB).
          </p>
        </div>
        <button
          type="button"
          onClick={handleDownload}
          disabled={!canDownload || !!downloadStatus}
          className="flex items-center justify-center gap-2 px-4 py-2.5 bg-gray-900 text-white font-medium rounded-xl text-sm min-h-[44px] transition-colors hover:bg-gray-800 disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
        >
          <Download className="w-4 h-4 shrink-0" aria-hidden="true" />
          {loading ? "Loading your data…" : downloadStatus ?? "Download ZIP"}
        </button>
      </div>
      {downloadError && <p role="alert" className="text-sm text-rose-700">{downloadError}</p>}

      <section aria-labelledby="cpa-sections" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="cpa-sections" className="text-lg font-semibold text-gray-900">What is in the package</h2>
          <div className="flex items-center gap-2">
            <label htmlFor="cpa-cadence" className="text-sm text-gray-600">Occupancy tax filing</label>
            <select
              id="cpa-cadence"
              value={cadence}
              onChange={e => setCadence(e.target.value as FilingCadence)}
              className={SELECT_CLASS}
            >
              <option value="quarterly">Quarterly</option>
              <option value="monthly">Monthly</option>
            </select>
          </div>
        </div>
        <ul className="bg-white border border-gray-200 rounded-xl divide-y divide-gray-100">
          {(pkg?.sections ?? []).map(section => (
            <li key={section.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-4">
              <div className="min-w-0">
                <p className="text-sm font-medium text-gray-900">{section.label}</p>
                <p className="text-sm text-gray-500">{section.holds}</p>
              </div>
              <div className="flex items-center justify-between sm:justify-end gap-4 shrink-0">
                <StatusBadge section={section} />
                <Link href={section.href} className="text-sm font-medium text-teal-700 hover:text-teal-800 min-h-[44px] inline-flex items-center">
                  Open page
                </Link>
              </div>
            </li>
          ))}
          {!pkg && <li className="p-4 text-sm text-gray-500">Loading your data…</li>}
        </ul>
      </section>

      <section aria-labelledby="cpa-open-items" className="space-y-3">
        <h2 id="cpa-open-items" className="text-lg font-semibold text-gray-900">Open items</h2>
        {pkg && pkg.openItems.length === 0 ? (
          <p className="text-sm text-gray-600 bg-white border border-gray-200 rounded-xl p-4">
            Nothing to fix. HostFi found no open items for {year}.
          </p>
        ) : (
          <ul className="bg-white border border-gray-200 rounded-xl divide-y divide-gray-100">
            {(pkg?.openItems ?? []).map(item => (
              <li key={item.id} className="p-4 flex flex-col sm:flex-row sm:items-start justify-between gap-2 sm:gap-4">
                <div className="min-w-0 flex items-start gap-3">
                  <AlertTriangle className="w-4 h-4 mt-0.5 text-amber-600 shrink-0" aria-hidden="true" />
                  <p className="text-sm text-gray-700 leading-relaxed">{item.message}</p>
                </div>
                <Link href={item.href} className="text-sm font-medium text-teal-700 hover:text-teal-800 min-h-[44px] inline-flex items-center shrink-0 pl-7 sm:pl-0">
                  Fix this
                </Link>
              </li>
            ))}
          </ul>
        )}
        <p className="text-sm text-gray-500">
          Receipt files attached to expenses are included in the ZIP, up to 200 MB in total. The expense ledger shows where each one is and flags expenses of $75 or more with no receipt. This is guidance, not tax advice. Confirm with your CPA.
        </p>
      </section>
    </div>
  );
}

export default function CpaPackagePage() {
  return (
    <UpgradeGate feature="cpa-package">
      <CpaPackageContent />
    </UpgradeGate>
  );
}
