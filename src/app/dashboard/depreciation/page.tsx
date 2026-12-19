"use client";

import { Fragment, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ChevronDown, ChevronRight } from "lucide-react";
import { UpgradeGate } from "@/components/upgrade-gate";
import { AssetForm, emptyAssetForm, formFromAsset, type AssetFormValues } from "@/components/depreciation/AssetForm";
import { useDashboardData } from "@/hooks/useDashboardData";
import { useDepreciationAssets } from "@/hooks/useDepreciationAssets";
import { downloadFile } from "@/lib/tax-export";
import { formatCurrency } from "@/lib/utils";
import {
  ASSET_CLASS_LABELS,
  buildingLifeSuggestion,
  conventionFor,
  depreciableBasis,
  depreciationForYear,
  methodFor,
  parseYMD,
  propertyAverageStay,
  scheduleForAsset,
  type ScheduleAsset,
} from "@/lib/depreciation";
import { depreciationCsv, form4562Html } from "@/lib/depreciation-export";
import type { DepreciationAsset } from "@/lib/types";

import { PageHeader } from "@/components/page-header";
function DepreciationContent() {
  const { properties, expenses, revenue, loading: dataLoading } = useDashboardData();
  const { assets, conventions, loading: assetsLoading, error: assetsError, refresh } = useDepreciationAssets();
  const router = useRouter();
  const searchParams = useSearchParams();
  const fromExpense = searchParams.get("fromExpense");

  const currentYear = new Date().getFullYear();
  const [year, setYear] = useState(currentYear);
  const [form, setForm] = useState<AssetFormValues | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [conventionSaving, setConventionSaving] = useState<number | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const handledExpense = useRef<string | null>(null);

  const taxProperties = useMemo(() => properties.filter(p => p.property_type !== "primary"), [properties]);

  const years = useMemo(() => {
    let first = currentYear - 2;
    for (const a of assets) {
      const y = parseYMD(a.placed_in_service)?.year;
      if (y && y < first) first = y;
    }
    const list: number[] = [];
    for (let y = currentYear; y >= first; y--) list.push(y);
    return list;
  }, [assets, currentYear]);

  const stayByProperty = useMemo(() => {
    const result: Record<string, ReturnType<typeof buildingLifeSuggestion>> = {};
    for (const property of taxProperties) {
      const rows = revenue
        .filter(r => r.property_id === property.id)
        .map(r => ({ nights: r.nights, check_in: r.check_in, check_out: r.check_out, payout_date: r.payout_date, date: r.date }));
      result[property.id] = buildingLifeSuggestion(propertyAverageStay(rows, year), year);
    }
    return result;
  }, [taxProperties, revenue, year]);

  const buildingLife = useMemo(
    () => Object.fromEntries(Object.entries(stayByProperty).map(([id, s]) => [id, s.years])) as Record<string, 27.5 | 39>,
    [stayByProperty]
  );

  const yearResult = useMemo(() => depreciationForYear(assets as ScheduleAsset[], year, conventions), [assets, year, conventions]);
  const propertyNames = useMemo(() => Object.fromEntries(properties.map(p => [p.id, p.name])), [properties]);

  // "Add as asset" from the tax page: /dashboard/depreciation?fromExpense=<id>
  useEffect(() => {
    if (!fromExpense || dataLoading || assetsLoading || handledExpense.current === fromExpense) return;
    handledExpense.current = fromExpense;
    const expense = expenses.find(e => e.id === fromExpense);
    if (!expense) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time note when opened from an expense link that no longer matches
      setNote("That expense could not be found.");
      return;
    }
    const existing = assets.find(a => a.expense_id === expense.id);
    if (existing) {
      setNote(`That expense is already covered by the asset "${existing.name}".`);
      return;
    }
    const base = emptyAssetForm(expense.property_id, buildingLife[expense.property_id] ?? 27.5);
    setForm({
      ...base,
      expense_id: expense.id,
      name: [expense.vendor, expense.description].filter(Boolean).join(" - ") || "Improvement",
      asset_class: "improvement",
      cost_basis: String(expense.amount),
      placed_in_service: expense.date.slice(0, 10),
      recovery_years: buildingLife[expense.property_id] ?? 27.5,
    });
    setFormError(null);
    const expenseYear = parseYMD(expense.date)?.year;
    if (expenseYear) setYear(expenseYear);
  }, [fromExpense, dataLoading, assetsLoading, expenses, assets, buildingLife]);

  const closeForm = () => {
    setForm(null);
    setFormError(null);
    if (fromExpense) router.replace("/dashboard/depreciation");
  };

  const submit = async (values: AssetFormValues) => {
    setSaving(true);
    setFormError(null);
    const payload = {
      property_id: values.property_id,
      expense_id: values.expense_id,
      name: values.name,
      asset_class: values.asset_class,
      cost_basis: values.cost_basis,
      land_value: values.asset_class === "building" ? values.land_value || 0 : 0,
      placed_in_service: values.placed_in_service,
      recovery_years: values.recovery_years,
      bonus: values.bonus,
      disposed_on: values.disposed_on || null,
      notes: values.notes || null,
    };
    try {
      const res = await fetch(values.id ? `/api/depreciation/${values.id}` : "/api/depreciation", {
        method: values.id ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFormError(typeof body.error === "string" ? body.error : "Could not save the asset.");
      } else {
        await refresh();
        setNote(values.id ? "Saved your changes." : "Asset added.");
        closeForm();
      }
    } catch {
      setFormError("Could not save the asset. Check your connection and try again.");
    }
    setSaving(false);
  };

  const remove = async (asset: DepreciationAsset) => {
    if (!window.confirm(`Delete "${asset.name}"? Its depreciation is removed from Schedule E line 18.`)) return;
    const res = await fetch(`/api/depreciation/${asset.id}`, { method: "DELETE" });
    if (res.ok) {
      await refresh();
      setNote("Asset deleted.");
    } else {
      setNote("Could not delete the asset.");
    }
  };

  const setConvention = async (taxYear: number, convention: "half_year" | "mid_quarter") => {
    setConventionSaving(taxYear);
    try {
      const res = await fetch("/api/depreciation/conventions", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tax_year: taxYear, convention }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNote(typeof body.error === "string" ? body.error : "Could not save the convention.");
      } else {
        await refresh();
        setNote(convention === "mid_quarter" ? `Using the mid-quarter convention for ${taxYear}.` : `Back to the half-year convention for ${taxYear}.`);
      }
    } catch {
      setNote("Could not save the convention. Check your connection and try again.");
    }
    setConventionSaving(null);
  };

  const toggle = (id: string) =>
    setExpanded(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const printWorksheet = () => {
    const popup = window.open("", "_blank");
    if (!popup) {
      setNote("Allow pop-ups to print the worksheet.");
      return;
    }
    popup.document.write(form4562Html(assets, propertyNames, year, yearResult.warnings, conventions));
    popup.document.close();
    popup.onload = () => popup.print();
  };

  const loading = dataLoading || assetsLoading;
  const startAdd = (propertyId: string) => {
    setForm(emptyAssetForm(propertyId, buildingLife[propertyId] ?? 27.5));
    setFormError(null);
  };

  return (
    <div className="space-y-6 sm:space-y-8">
      <PageHeader
        title="Depreciation"
        subtitle={
          <>
            Depreciation schedules. Buildings, improvements, furniture and land improvements, depreciated with IRS MACRS tables. The year&apos;s total is Schedule E line 18.
          </>
        }
        actions={
          <>
          <label htmlFor="dep-year" className="text-sm text-gray-600">Year</label>
          <select id="dep-year" value={year} onChange={e => setYear(Number(e.target.value))} className="px-3 py-2 text-sm border border-gray-200 rounded-lg">
            {years.map(value => <option key={value} value={value}>{value}</option>)}
          </select>
          <button
            type="button"
            onClick={() => downloadFile(depreciationCsv(assets, propertyNames, year, conventions), `hostfi-depreciation-${year}.csv`, "text/csv")}
            disabled={assets.length === 0}
            className="px-3 py-2 text-sm font-medium border border-gray-200 rounded-lg disabled:opacity-40"
          >
            Export CSV
          </button>
          <button type="button" onClick={printWorksheet} disabled={assets.length === 0} className="px-3 py-2 text-sm font-medium border border-gray-200 rounded-lg disabled:opacity-40">
            Form 4562 worksheet
          </button>
          </>
        }
      />

      <p className="text-sm text-gray-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
        This is a worksheet, not tax advice. Recovery periods, conventions and bonus depreciation should be confirmed with your CPA.
      </p>

      {assetsError && <p role="alert" className="text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">{assetsError}</p>}
      {note && <p className="text-sm text-gray-700 bg-gray-50 border border-gray-200 rounded-lg px-3 py-2">{note}</p>}
      {yearResult.midQuarterYears.map(w => (
        <div key={w.year} className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 space-y-2">
          <p>{w.message}</p>
          <p className="text-xs text-amber-900">
            The 40% test counts all of your business property, not only what is in HostFi, so confirm with a CPA.
          </p>
          <button
            type="button"
            onClick={() => setConvention(w.year, w.elected ? "half_year" : "mid_quarter")}
            disabled={conventionSaving === w.year}
            className="px-3 py-1.5 text-xs font-medium border border-amber-300 bg-white rounded-lg text-amber-900 disabled:opacity-40"
          >
            {w.elected ? `Switch back to half-year for ${w.year}` : `Use mid-quarter convention for ${w.year}`}
          </button>
        </div>
      ))}

      {form && (
        <AssetForm
          initial={form}
          properties={taxProperties}
          buildingLife={buildingLife}
          saving={saving}
          error={formError}
          onSubmit={submit}
          onCancel={closeForm}
        />
      )}

      <section className="bg-white border border-gray-200 rounded-xl p-5 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-semibold text-gray-900">Total depreciation for {year}</h2>
        <p className="text-2xl font-bold tabular-nums">{formatCurrency(yearResult.total)}</p>
        {yearResult.bonus > 0 && (
          <p className="text-sm text-gray-600 w-full">
            {formatCurrency(yearResult.regular)} regular + {formatCurrency(yearResult.bonus)} bonus
          </p>
        )}
      </section>

      {loading ? (
        <p className="text-sm text-gray-500">Loading your assets…</p>
      ) : taxProperties.length === 0 ? (
        <p className="text-sm text-gray-600 bg-white border border-gray-200 rounded-xl p-6">Add a rental property to start depreciation schedules.</p>
      ) : (
        taxProperties.map(property => {
          const propertyAssets = assets.filter(a => a.property_id === property.id);
          const suggestion = stayByProperty[property.id];
          const isArbitrage = property.property_type === "arbitrage";
          return (
            <section key={property.id} className="bg-white border border-gray-200 rounded-xl p-5 space-y-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="text-lg font-semibold text-gray-900">{property.name}</h2>
                <p className="text-sm text-gray-600">
                  {year} depreciation: <span className="font-semibold tabular-nums">{formatCurrency(yearResult.byProperty[property.id] ?? 0)}</span>
                </p>
              </div>

              {isArbitrage ? (
                <p className="text-sm text-gray-700 bg-gray-50 border border-gray-200 rounded-lg px-3 py-2">
                  Rental arbitrage: you do not own the building, so it cannot have a building asset. Furniture, appliances and your own improvements can still be depreciated.
                </p>
              ) : (
                <div className="text-sm text-gray-700 bg-gray-50 border border-gray-200 rounded-lg px-3 py-2 space-y-1">
                  <p>
                    <span className="font-medium">Suggested building life: {suggestion.years} years.</span>{" "}
                    {suggestion.reason}
                  </p>
                  <p className="text-xs text-gray-500">You can override this on each asset. Confirm with your CPA.</p>
                </div>
              )}

              {propertyAssets.length === 0 ? (
                <p className="text-sm text-gray-600">No assets yet.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-left text-[10px] uppercase tracking-wider text-gray-500 border-b border-gray-200">
                        <th className="py-2 pr-3">Asset</th>
                        <th className="py-2 pr-3">Class</th>
                        <th className="py-2 pr-3">In service</th>
                        <th className="py-2 pr-3 text-right">Basis</th>
                        <th className="py-2 pr-3 text-right">Life</th>
                        <th className="py-2 pr-3">Bonus</th>
                        <th className="py-2 pr-3 text-right">{year}</th>
                        <th className="py-2 pr-3 text-right">Accumulated</th>
                        <th className="py-2"><span className="sr-only">Actions</span></th>
                      </tr>
                    </thead>
                    <tbody>
                      {propertyAssets.map(asset => {
                        const schedule = scheduleForAsset(asset as ScheduleAsset, conventions);
                        const row = yearResult.byAsset[asset.id];
                        const accumulated = schedule.filter(r => r.year <= year).pop()?.accumulated ?? 0;
                        const isOpen = expanded.has(asset.id);
                        return (
                          <Fragment key={asset.id}>
                            <tr className="border-b border-gray-100 align-top">
                              <td className="py-2 pr-3">
                                <button type="button" onClick={() => toggle(asset.id)} aria-expanded={isOpen} className="flex items-center gap-1 text-left font-medium text-gray-900">
                                  {isOpen ? <ChevronDown className="w-4 h-4" aria-hidden="true" /> : <ChevronRight className="w-4 h-4" aria-hidden="true" />}
                                  {asset.name}
                                </button>
                                {asset.expense_id && <span className="ml-5 text-xs text-gray-500">From an expense</span>}
                                {asset.disposed_on && <span className="ml-5 text-xs text-gray-500 block">Disposed {asset.disposed_on}</span>}
                              </td>
                              <td className="py-2 pr-3">{ASSET_CLASS_LABELS[asset.asset_class]}</td>
                              <td className="py-2 pr-3 whitespace-nowrap">{asset.placed_in_service}</td>
                              <td className="py-2 pr-3 text-right tabular-nums">{formatCurrency(depreciableBasis(asset))}</td>
                              <td className="py-2 pr-3 text-right">{asset.recovery_years} yrs <span className="text-xs text-gray-500">{conventionFor(asset.recovery_years, asset.placed_in_service, conventions)} {methodFor(asset.recovery_years)}</span></td>
                              <td className="py-2 pr-3">{asset.bonus ? "Yes" : "No"}</td>
                              <td className="py-2 pr-3 text-right tabular-nums font-medium">{formatCurrency(row?.total ?? 0)}</td>
                              <td className="py-2 pr-3 text-right tabular-nums">{formatCurrency(accumulated)}</td>
                              <td className="py-2 whitespace-nowrap">
                                <button type="button" onClick={() => { setForm(formFromAsset(asset)); setFormError(null); }} className="text-xs font-medium text-gray-700 underline mr-3">Edit</button>
                                <button type="button" onClick={() => remove(asset)} className="text-xs font-medium text-rose-700 underline">Delete</button>
                              </td>
                            </tr>
                            {isOpen && (
                              <tr className="bg-gray-50">
                                <td colSpan={9} className="p-3">
                                  <table className="w-full text-xs">
                                    <thead>
                                      <tr className="text-left text-gray-500">
                                        <th className="py-1 pr-3">Year</th>
                                        <th className="py-1 pr-3 text-right">Regular</th>
                                        <th className="py-1 pr-3 text-right">Bonus</th>
                                        <th className="py-1 pr-3 text-right">Total</th>
                                        <th className="py-1 pr-3 text-right">Accumulated</th>
                                        <th className="py-1 text-right">Remaining basis</th>
                                      </tr>
                                    </thead>
                                    <tbody>
                                      {schedule.map(r => (
                                        <tr key={r.year} className={r.year === year ? "font-semibold" : ""}>
                                          <td className="py-1 pr-3">{r.year}</td>
                                          <td className="py-1 pr-3 text-right tabular-nums">{formatCurrency(r.regular)}</td>
                                          <td className="py-1 pr-3 text-right tabular-nums">{formatCurrency(r.bonus)}</td>
                                          <td className="py-1 pr-3 text-right tabular-nums">{formatCurrency(r.total)}</td>
                                          <td className="py-1 pr-3 text-right tabular-nums">{formatCurrency(r.accumulated)}</td>
                                          <td className="py-1 text-right tabular-nums">{formatCurrency(r.remainingBasis)}</td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                </td>
                              </tr>
                            )}
                          </Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
              {propertyAssets.some(a => conventionFor(a.recovery_years, a.placed_in_service, conventions) === "MQ") && (
                <p className="text-xs text-gray-500">
                  MQ = mid-quarter convention, elected for the year the asset was placed in service. The first-year deduction depends on the quarter placed in service. HY = half-year, MM = mid-month.
                </p>
              )}

              <button type="button" onClick={() => startAdd(property.id)} className="px-3 py-2 text-sm font-medium text-white bg-gray-900 rounded-lg">
                Add asset
              </button>
            </section>
          );
        })
      )}
    </div>
  );
}

export default function DepreciationPage() {
  return (
    <UpgradeGate feature="tax-prep" label="Depreciation schedules">
      <Suspense fallback={<p className="text-sm text-gray-500 p-6">Loading…</p>}>
        <DepreciationContent />
      </Suspense>
    </UpgradeGate>
  );
}
