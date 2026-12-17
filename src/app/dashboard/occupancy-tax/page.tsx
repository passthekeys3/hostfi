"use client";

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import {  } from "lucide-react";
import Link from "next/link";
import { useDashboardData } from "@/hooks/useDashboardData";
import { usePermits } from "@/hooks/usePermits";
import { permitsExpiringSoon, permitTypeLabel } from "@/lib/permits";
import { formatCurrency, formatDate, todayDateInput } from "@/lib/utils";
import { downloadFile } from "@/lib/tax-export";
import { FEATURE_UNAVAILABLE } from "@/lib/user-messages";
import { PageHeader } from "@/components/page-header";
import {
  NO_RATE_NOTE,
  buildOccupancyLedger,
  groupLedgerByPeriod,
  occupancyLedgerCsv,
  stayDate,
  type FilingCadence,
  type OccupancyLedgerRow,
  type OccupancyRate,
  type OccupancyRemittance,
} from "@/lib/occupancy-tax";

function moneyText(value: number | null): string {
  return value == null ? "—" : formatCurrency(value);
}

type MoneyDraft = { collected: string; remittedPlatform: string; remittedHost: string };
const EMPTY_DRAFT: MoneyDraft = { collected: "", remittedPlatform: "", remittedHost: "" };
const MONEY_INPUT = "w-24 px-2 py-1.5 text-sm text-right border border-gray-200 rounded-lg tabular-nums";

function rowKey(row: { propertyId: string; periodStart: string }): string {
  return `${row.propertyId}:${row.periodStart}`;
}

function draftMoney(value: string): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

export default function OccupancyTaxPage() {
  const { properties, revenue, loading } = useDashboardData();
  const { permits } = usePermits();
  const [year, setYear] = useState(new Date().getFullYear());
  const [cadence, setCadence] = useState<FilingCadence>("quarterly");
  const [rates, setRates] = useState<OccupancyRate[]>([]);
  const [remittances, setRemittances] = useState<OccupancyRemittance[]>([]);
  const [rateDrafts, setRateDrafts] = useState<Record<string, { jurisdiction: string; rate: string }>>({});
  const [moneyDrafts, setMoneyDrafts] = useState<Record<string, MoneyDraft>>({});
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [savingPeriod, setSavingPeriod] = useState<string | null>(null);
  const keepDrafts = useRef<Set<string>>(new Set());
  const [note, setNote] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const years = useMemo(() => {
    const found = new Set<number>([new Date().getFullYear()]);
    for (const row of revenue) {
      const date = stayDate({ propertyId: row.property_id, date: row.date, checkIn: row.check_in, amount: row.amount });
      if (date) found.add(Number(date.slice(0, 4)));
    }
    return [...found].sort((a, b) => b - a);
  }, [revenue]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { createClient } = await import("@/lib/supabase/client");
      const supabase = createClient();
      if (!supabase) return;
      const [rateResult, remittanceResult] = await Promise.all([
        supabase.from("occupancy_tax_rates").select("property_id, jurisdiction, rate_percent"),
        supabase.from("occupancy_tax_remittances").select("property_id, period_start, cadence, collected_by_platform, remitted_by_platform, remitted_by_host"),
      ]);
      if (cancelled) return;
      if (rateResult.error || remittanceResult.error) {
        console.error("Occupancy tax tables are missing:", rateResult.error || remittanceResult.error);
        setNote(FEATURE_UNAVAILABLE);
        return;
      }
      const nextRates = (rateResult.data || []).map(row => ({
        propertyId: row.property_id as string,
        jurisdiction: (row.jurisdiction as string) || "",
        ratePercent: Number(row.rate_percent),
      }));
      setRates(nextRates);
      setRateDrafts(Object.fromEntries(nextRates.map(rate => [rate.propertyId, {
        jurisdiction: rate.jurisdiction,
        rate: String(rate.ratePercent),
      }])));
      setRemittances((remittanceResult.data || []).map(row => ({
        propertyId: row.property_id as string,
        periodStart: String(row.period_start).slice(0, 10),
        cadence: row.cadence as FilingCadence,
        collectedByPlatform: Number(row.collected_by_platform) || 0,
        remittedByPlatform: Number(row.remitted_by_platform) || 0,
        remittedByHost: Number(row.remitted_by_host) || 0,
      })));
      setNote(null);
    })();
    return () => { cancelled = true; };
  }, []);

  const rows = useMemo(() => buildOccupancyLedger(
    properties.map(property => ({ id: property.id, name: property.name })),
    revenue.map(row => ({
      propertyId: row.property_id,
      date: row.date,
      checkIn: row.check_in,
      checkOut: row.check_out,
      nights: row.nights,
      amount: row.amount || 0,
      notes: row.notes,
    })),
    rates,
    remittances,
    year,
    cadence
  ), [properties, revenue, rates, remittances, year, cadence]);

  const grouped = useMemo(() => groupLedgerByPeriod(rows, year, cadence), [rows, year, cadence]);

  const expiringPermits = useMemo(
    () => permitsExpiringSoon(permits, todayDateInput(), 30),
    [permits]
  );

  useEffect(() => {
    const keep = keepDrafts.current;
    keepDrafts.current = new Set();
    setMoneyDrafts(prev => Object.fromEntries(rows.map(row => {
      const key = rowKey(row);
      if (keep.has(key) && prev[key]) return [key, prev[key]];
      return [key, {
        collected: row.collectedByPlatform ? String(row.collectedByPlatform) : "",
        remittedPlatform: row.remittedByPlatform ? String(row.remittedByPlatform) : "",
        remittedHost: row.remittedByHost ? String(row.remittedByHost) : "",
      }];
    })));
  }, [rows]);

  const isDirty = (row: OccupancyLedgerRow) => {
    const draft = moneyDrafts[rowKey(row)] || EMPTY_DRAFT;
    return draftMoney(draft.collected) !== row.collectedByPlatform
      || draftMoney(draft.remittedPlatform) !== row.remittedByPlatform
      || draftMoney(draft.remittedHost) !== row.remittedByHost;
  };

  const setDraft = (row: OccupancyLedgerRow, field: keyof MoneyDraft, value: string) => {
    const key = rowKey(row);
    setMoneyDrafts(prev => ({ ...prev, [key]: { ...(prev[key] || EMPTY_DRAFT), [field]: value } }));
  };

  const signedInClient = async () => {
    const { createClient } = await import("@/lib/supabase/client");
    const supabase = createClient();
    if (!supabase) return null;
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return null;
    return { supabase, userId: user.id };
  };

  const saveRate = async (propertyId: string) => {
    const draft = rateDrafts[propertyId] || { jurisdiction: "", rate: "" };
    const ratePercent = Number(draft.rate);
    if (!draft.jurisdiction.trim() || !Number.isFinite(ratePercent) || ratePercent < 0 || ratePercent > 100) {
      setNote("Enter the jurisdiction name you use and a rate from 0 to 100. HostFi does not look one up.");
      return;
    }
    setSaving(true);
    const client = await signedInClient();
    if (!client) {
      setNote("Sign in to save a rate.");
      setSaving(false);
      return;
    }
    const { error } = await client.supabase.from("occupancy_tax_rates").upsert({
      user_id: client.userId,
      property_id: propertyId,
      jurisdiction: draft.jurisdiction.trim(),
      rate_percent: ratePercent,
      updated_at: new Date().toISOString(),
    }, { onConflict: "user_id,property_id" });
    if (error) {
      console.error("Could not save occupancy tax rate:", error);
      setNote(FEATURE_UNAVAILABLE);
    } else {
      setRates(prev => {
        const rest = prev.filter(rate => rate.propertyId !== propertyId);
        return [...rest, { propertyId, jurisdiction: draft.jurisdiction.trim(), ratePercent }];
      });
      setNote("Saved the rate you entered.");
    }
    setSaving(false);
  };

  const savePeriod = async (periodLabel: string, periodRows: OccupancyLedgerRow[]) => {
    const changed = periodRows.filter(isDirty);
    if (changed.length === 0) return;
    const periodStart = periodRows[0].periodStart;
    setSavingPeriod(periodStart);
    setRowErrors(prev => {
      const next = { ...prev };
      for (const row of changed) delete next[rowKey(row)];
      return next;
    });
    const client = await signedInClient();
    if (!client) {
      setNote("Sign in to save remittance amounts.");
      setSavingPeriod(null);
      return;
    }
    const saved: OccupancyRemittance[] = [];
    const failed: Record<string, string> = {};
    for (const row of changed) {
      const draft = moneyDrafts[rowKey(row)] || EMPTY_DRAFT;
      const next: OccupancyRemittance = {
        propertyId: row.propertyId,
        periodStart: row.periodStart,
        cadence,
        collectedByPlatform: draftMoney(draft.collected),
        remittedByPlatform: draftMoney(draft.remittedPlatform),
        remittedByHost: draftMoney(draft.remittedHost),
      };
      const { error } = await client.supabase.from("occupancy_tax_remittances").upsert({
        user_id: client.userId,
        property_id: next.propertyId,
        period_start: next.periodStart,
        cadence,
        collected_by_platform: next.collectedByPlatform,
        remitted_by_platform: next.remittedByPlatform,
        remitted_by_host: next.remittedByHost,
        updated_at: new Date().toISOString(),
      }, { onConflict: "user_id,property_id,period_start,cadence" });
      if (error) {
        console.error("Could not save occupancy tax remittance:", error);
        failed[rowKey(row)] = FEATURE_UNAVAILABLE;
      } else {
        saved.push(next);
      }
    }
    if (saved.length > 0) {
      // Keep what was typed for rows that failed, so it is not lost when the ledger rebuilds.
      keepDrafts.current = new Set(Object.keys(failed));
      setRemittances(prev => {
        const rest = prev.filter(item => !saved.some(next =>
          next.propertyId === item.propertyId && next.periodStart === item.periodStart && item.cadence === cadence));
        return [...rest, ...saved];
      });
    }
    const failedCount = Object.keys(failed).length;
    setRowErrors(prev => ({ ...prev, ...failed }));
    if (failedCount === 0) {
      setNote(`Saved ${saved.length} ${saved.length === 1 ? "property" : "properties"} for ${periodLabel}.`);
    } else {
      setNote(`Saved ${saved.length} of ${changed.length} for ${periodLabel}. ${failedCount} could not be saved. See the rows marked below.`);
    }
    setSavingPeriod(null);
  };

  return (
    <div className="space-y-6 sm:space-y-8">
      <PageHeader
        title="Occupancy tax"
        subtitle={
          <>
            Occupancy tax ledger. Gross bookings for each property and filing period, the rate you enter, tax the platform collected or remitted, and the balance you still have to remit. HostFi is not a tax advisor and does not look up town or county rates.
          </>
        }
        actions={
          <>
          <label htmlFor="occ-year" className="text-sm text-gray-600">Year</label>
          <select id="occ-year" value={year} onChange={e => setYear(Number(e.target.value))} className="px-3 py-2 text-sm border border-gray-200 rounded-lg">
            {years.map(value => <option key={value} value={value}>{value}</option>)}
          </select>
          <div className="flex rounded-lg border border-gray-200 overflow-hidden" role="group" aria-label="Filing period">
            {(["monthly", "quarterly"] as FilingCadence[]).map(value => (
              <button
                key={value}
                type="button"
                onClick={() => setCadence(value)}
                aria-pressed={cadence === value}
                className={`px-3 py-2 text-sm capitalize ${cadence === value ? "bg-gray-900 text-white" : "bg-white text-gray-700"}`}
              >
                {value}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => downloadFile(occupancyLedgerCsv(rows), `hostfi-occupancy-tax-${year}-${cadence}.csv`, "text/csv")}
            disabled={rows.length === 0}
            className="px-3 py-2 text-sm font-medium border border-gray-200 rounded-lg disabled:opacity-40"
          >
            Export CSV
          </button>
          </>
        }
      />

      <p className="text-sm text-gray-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
        The rate is applied to gross bookings you recorded for stays in the period. HostFi does not have a separate taxable-rent amount, and a platform&apos;s own tax line can disagree with the town. Confirm the rate and what you owe with the jurisdiction or a tax professional before you file or pay.
      </p>

      {expiringPermits.length > 0 && (
        <div role="status" className="text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
          <p className="font-medium">
            {expiringPermits.length === 1 ? "1 permit expires" : `${expiringPermits.length} permits expire`} within 30 days.{" "}
            <Link href="/dashboard/permits" className="underline">Review permits</Link>
          </p>
          <ul className="mt-1 text-xs space-y-0.5">
            {expiringPermits.slice(0, 3).map(permit => (
              <li key={permit.id}>
                {properties.find(property => property.id === permit.property_id)?.name ?? "Property"}: {permitTypeLabel(permit.permit_type)}, {permit.jurisdiction}, expires {formatDate(permit.expires_on)}
              </li>
            ))}
            {expiringPermits.length > 3 && <li>and {expiringPermits.length - 3} more</li>}
          </ul>
        </div>
      )}

      {note && <p className="text-sm text-gray-700 bg-gray-50 border border-gray-200 rounded-lg px-3 py-2">{note}</p>}

      <section className="bg-white border border-gray-200 rounded-xl p-5 space-y-4">
        <h2 className="text-lg font-semibold text-gray-900">Rates you enter</h2>
        {properties.length === 0 ? (
          <p className="text-sm text-gray-600">Add a property before entering a rate.</p>
        ) : (
          <div className="space-y-3">
            {properties.map(property => {
              const draft = rateDrafts[property.id] || { jurisdiction: "", rate: "" };
              return (
                <div key={property.id} className="grid sm:grid-cols-[1fr_1fr_8rem_auto] gap-2 items-end">
                  <p className="text-sm font-medium text-gray-900 sm:col-span-4">{property.name}</p>
                  <label className="text-xs text-gray-600 block">
                    Jurisdiction
                    <input
                      value={draft.jurisdiction}
                      onChange={e => setRateDrafts(prev => ({ ...prev, [property.id]: { ...draft, jurisdiction: e.target.value } }))}
                      className="mt-1 w-full px-3 py-2 text-sm border border-gray-200 rounded-lg"
                      placeholder="Name you use for this town or county"
                    />
                  </label>
                  <label className="text-xs text-gray-600 block">
                    Rate percent
                    <input
                      inputMode="decimal"
                      value={draft.rate}
                      onChange={e => setRateDrafts(prev => ({ ...prev, [property.id]: { ...draft, rate: e.target.value } }))}
                      className="mt-1 w-full px-3 py-2 text-sm border border-gray-200 rounded-lg"
                      placeholder="You enter this"
                    />
                  </label>
                  <button type="button" onClick={() => saveRate(property.id)} disabled={saving} className="px-3 py-2 text-sm font-medium text-white bg-gray-900 rounded-lg disabled:opacity-50">
                    Save rate
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {loading ? (
        <p className="text-sm text-gray-500">Loading your bookings…</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-gray-600 bg-white border border-gray-200 rounded-xl p-6">
          No stays for {year}. This page does not fill in sample tax or sample revenue.
        </p>
      ) : (
        <div className="space-y-4">
          {grouped.periods.map(period => {
            const changedCount = period.rows.filter(isDirty).length;
            const busy = savingPeriod === period.periodStart;
            return (
              <section key={period.periodStart} aria-labelledby={`occ-${period.periodStart}`} className="bg-white border border-gray-200 rounded-xl p-4 sm:p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 id={`occ-${period.periodStart}`} className="text-lg font-semibold text-gray-900">{period.periodLabel}</h2>
                  <button
                    type="button"
                    onClick={() => savePeriod(period.periodLabel, period.rows)}
                    disabled={saving || savingPeriod !== null || changedCount === 0}
                    className="px-3 py-2 text-sm font-medium text-white bg-gray-900 rounded-lg disabled:opacity-50 min-h-[40px]"
                  >
                    {busy ? "Saving…" : `Save ${period.periodLabel}`}{!busy && changedCount > 0 ? ` (${changedCount})` : ""}
                  </button>
                </div>
                {period.missingRate && (
                  <p className="text-sm text-gray-600">{NO_RATE_NOTE} Properties without a rate show a dash for tax and balance.</p>
                )}

                {/* Table, sm and up */}
                <div className="hidden sm:block overflow-x-auto -mx-1 px-1">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-left text-xs font-medium text-gray-500 border-b border-gray-100">
                        <th scope="col" className="py-2 pr-3 font-medium">Property</th>
                        <th scope="col" className="py-2 px-2 font-medium text-right">Stays</th>
                        <th scope="col" className="py-2 px-2 font-medium text-right">Nights</th>
                        <th scope="col" className="py-2 px-2 font-medium text-right">Gross bookings</th>
                        <th scope="col" className="py-2 px-2 font-medium text-right">Your rate</th>
                        <th scope="col" className="py-2 px-2 font-medium text-right">Tax at your rate</th>
                        <th scope="col" className="py-2 px-2 font-medium text-right">Collected by platform</th>
                        <th scope="col" className="py-2 px-2 font-medium text-right">Platform remitted</th>
                        <th scope="col" className="py-2 px-2 font-medium text-right">You remitted</th>
                        <th scope="col" className="py-2 px-2 font-medium text-right">Host balance</th>
                        <th scope="col" className="py-2 pl-2 font-medium text-right">Running balance</th>
                      </tr>
                    </thead>
                    <tbody>
                      {period.rows.map(row => {
                        const key = rowKey(row);
                        const draft = moneyDrafts[key] || EMPTY_DRAFT;
                        const extraNotes = row.notes.filter(item => item !== NO_RATE_NOTE);
                        return (
                          <Fragment key={key}>
                            <tr className="border-b border-gray-50 align-middle">
                              <th scope="row" className="py-2 pr-3 text-left font-medium text-gray-900">
                                {row.propertyName}
                                {row.jurisdiction && <span className="block text-xs font-normal text-gray-500">{row.jurisdiction}</span>}
                              </th>
                              <td className="py-2 px-2 text-right tabular-nums">{row.bookingCount}</td>
                              <td className="py-2 px-2 text-right tabular-nums">{row.nights == null ? "—" : row.nights}</td>
                              <td className="py-2 px-2 text-right tabular-nums">{formatCurrency(row.grossBookings)}</td>
                              <td className="py-2 px-2 text-right tabular-nums">{row.ratePercent == null ? "—" : `${row.ratePercent}%`}</td>
                              <td className="py-2 px-2 text-right tabular-nums">{moneyText(row.taxAtRate)}</td>
                              <td className="py-2 px-2 text-right">
                                <input aria-label={`${row.propertyName} ${period.periodLabel}: tax collected by the platform`} inputMode="decimal" value={draft.collected} onChange={e => setDraft(row, "collected", e.target.value)} className={MONEY_INPUT} />
                              </td>
                              <td className="py-2 px-2 text-right">
                                <input aria-label={`${row.propertyName} ${period.periodLabel}: tax the platform remitted`} inputMode="decimal" value={draft.remittedPlatform} onChange={e => setDraft(row, "remittedPlatform", e.target.value)} className={MONEY_INPUT} />
                              </td>
                              <td className="py-2 px-2 text-right">
                                <input aria-label={`${row.propertyName} ${period.periodLabel}: tax you already remitted`} inputMode="decimal" value={draft.remittedHost} onChange={e => setDraft(row, "remittedHost", e.target.value)} className={MONEY_INPUT} />
                              </td>
                              <td className="py-2 px-2 text-right font-medium tabular-nums">{moneyText(row.hostBalance)}</td>
                              <td className="py-2 pl-2 text-right font-medium tabular-nums">{moneyText(row.runningBalance)}</td>
                            </tr>
                            {(extraNotes.length > 0 || rowErrors[key]) && (
                              <tr className="border-b border-gray-50">
                                <td colSpan={11} className="pb-2 text-xs">
                                  {rowErrors[key] && <p role="alert" className="text-rose-600">{row.propertyName}: {rowErrors[key]}</p>}
                                  {extraNotes.map(item => <p key={item} className="text-gray-600">{row.propertyName}: {item}</p>)}
                                </td>
                              </tr>
                            )}
                          </Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Stacked blocks, below sm */}
                <div className="sm:hidden space-y-3">
                  {period.rows.map(row => {
                    const key = rowKey(row);
                    const draft = moneyDrafts[key] || EMPTY_DRAFT;
                    const extraNotes = row.notes.filter(item => item !== NO_RATE_NOTE);
                    return (
                      <div key={key} className="rounded-lg border border-gray-100 bg-gray-50/60 p-3 space-y-3">
                        <div>
                          <p className="text-sm font-semibold text-gray-900">{row.propertyName}</p>
                          {row.jurisdiction && <p className="text-xs text-gray-500">{row.jurisdiction}</p>}
                        </div>
                        <dl className="grid grid-cols-3 gap-x-2 gap-y-2 text-xs">
                          <div><dt className="text-gray-500">Stays</dt><dd className="font-medium text-sm">{row.bookingCount}</dd></div>
                          <div><dt className="text-gray-500">Nights</dt><dd className="font-medium text-sm">{row.nights == null ? "—" : row.nights}</dd></div>
                          <div><dt className="text-gray-500">Your rate</dt><dd className="font-medium text-sm">{row.ratePercent == null ? "—" : `${row.ratePercent}%`}</dd></div>
                          <div className="col-span-3"><dt className="text-gray-500">Gross bookings</dt><dd className="font-medium text-sm">{formatCurrency(row.grossBookings)}</dd></div>
                          <div className="col-span-3"><dt className="text-gray-500">Tax at your rate</dt><dd className="font-medium text-sm">{moneyText(row.taxAtRate)}</dd></div>
                        </dl>
                        <div className="grid grid-cols-3 gap-2">
                          <label className="text-[11px] leading-tight text-gray-600 block">
                            Collected by platform
                            <input inputMode="decimal" value={draft.collected} onChange={e => setDraft(row, "collected", e.target.value)} className="mt-1 w-full min-w-0 px-2 py-2 text-sm border border-gray-200 rounded-lg bg-white" />
                          </label>
                          <label className="text-[11px] leading-tight text-gray-600 block">
                            Platform remitted
                            <input inputMode="decimal" value={draft.remittedPlatform} onChange={e => setDraft(row, "remittedPlatform", e.target.value)} className="mt-1 w-full min-w-0 px-2 py-2 text-sm border border-gray-200 rounded-lg bg-white" />
                          </label>
                          <label className="text-[11px] leading-tight text-gray-600 block">
                            You remitted
                            <input inputMode="decimal" value={draft.remittedHost} onChange={e => setDraft(row, "remittedHost", e.target.value)} className="mt-1 w-full min-w-0 px-2 py-2 text-sm border border-gray-200 rounded-lg bg-white" />
                          </label>
                        </div>
                        <dl className="grid grid-cols-2 gap-2 text-xs border-t border-gray-100 pt-2">
                          <div><dt className="text-gray-500">Host balance</dt><dd className="font-semibold text-sm">{moneyText(row.hostBalance)}</dd></div>
                          <div><dt className="text-gray-500">Running balance</dt><dd className="font-semibold text-sm">{moneyText(row.runningBalance)}</dd></div>
                        </dl>
                        {rowErrors[key] && <p role="alert" className="text-xs text-rose-600">{rowErrors[key]}</p>}
                        {extraNotes.map(item => <p key={item} className="text-xs text-gray-600">{item}</p>)}
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}
          {grouped.emptyPeriodLabels.length > 0 && (
            <p className="text-sm text-gray-500 px-1">
              No bookings recorded for {grouped.emptyPeriodLabels.join(", ")}.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
