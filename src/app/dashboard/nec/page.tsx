"use client";

import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, Copy, FileText, Send } from "lucide-react";
import { useDashboardData } from "@/hooks/useDashboardData";
import { formatCurrency } from "@/lib/utils";
import Link from "next/link";
import { UTILITY_LABELS } from "@/lib/types";
import { downloadFile } from "@/lib/tax-export";
import { FEATURE_UNAVAILABLE } from "@/lib/user-messages";
import { PageHeader } from "@/components/page-header";
import {
  NEC_EXEMPT_REASONS,
  NEC_EXEMPT_REASON_LABELS,
  describeLikelyNonVendor,
  isNecExemptReason,
  necRollupCsv,
  rollupVendors,
  tinLast4OrReject,
  vendorsMissingW9,
  type NecExemptReason,
  type VendorRollupRow,
  type VendorTaxProfile,
} from "@/lib/nec-1099";
import { fetchVendorProfiles } from "@/lib/vendor-profiles";
import { mergeReceivedW9, summarizeW9ByVendor, type W9RequestRow } from "@/lib/w9";

interface RequestDialog {
  vendorKey: string;
  vendorName: string;
  email: string;
  busy: boolean;
  error: string | null;
  link: string | null;
  emailSent: boolean;
  copied: boolean;
}

function shortDate(value: string): string {
  return value.slice(0, 10);
}

export default function NecPage() {
  const { expenses, loading } = useDashboardData();
  const [year, setYear] = useState(new Date().getFullYear());
  const [profiles, setProfiles] = useState<VendorTaxProfile[]>([]);
  const [exemptionsAvailable, setExemptionsAvailable] = useState(true);
  const [drafts, setDrafts] = useState<Record<string, { w9: boolean; last4: string }>>({});
  const [note, setNote] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [requests, setRequests] = useState<W9RequestRow[]>([]);
  const [dialog, setDialog] = useState<RequestDialog | null>(null);

  const years = useMemo(() => {
    const found = new Set<number>([new Date().getFullYear()]);
    for (const expense of expenses) {
      if (expense.date) found.add(Number(expense.date.slice(0, 4)));
    }
    return [...found].sort((a, b) => b - a);
  }, [expenses]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { createClient } = await import("@/lib/supabase/client");
      const supabase = createClient();
      if (!supabase) return;
      const result = await fetchVendorProfiles(supabase);
      if (cancelled) return;
      if (result.error) {
        console.error("vendor_tax_profiles is missing:", result.error);
        setNote(FEATURE_UNAVAILABLE);
        return;
      }
      setProfiles(result.profiles);
      setExemptionsAvailable(result.exemptionsAvailable);
      setNote(null);
    })();
    return () => { cancelled = true; };
  }, []);

  const loadRequests = async () => {
    try {
      const res = await fetch("/api/nec/w9-requests");
      if (!res.ok) throw new Error(`status ${res.status}`);
      const data = await res.json();
      setRequests((data.requests || []) as W9RequestRow[]);
    } catch (error) {
      console.error("Could not load W-9 requests:", error);
      setNote(FEATURE_UNAVAILABLE);
    }
  };

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadRequests();
  }, []);

  // A vendor is "W-9 on file" if the W-9 flag was ticked by hand or a W-9 was uploaded.
  const effectiveProfiles = useMemo(() => mergeReceivedW9(profiles, requests), [profiles, requests]);
  const w9ByVendor = useMemo(() => summarizeW9ByVendor(requests), [requests]);

  const rollup = useMemo(() => rollupVendors(
    expenses.map(expense => ({
      id: expense.id,
      description: expense.description,
      notes: expense.notes,
      vendor: expense.vendor,
      amount: expense.amount,
      date: expense.date,
      status: expense.status,
      paidAt: expense.paid_at,
      category: expense.category,
    })),
    effectiveProfiles,
    year
  ), [expenses, effectiveProfiles, year]);
  const missingW9 = useMemo(() => vendorsMissingW9(rollup), [rollup]);
  const reportableRows = useMemo(() => rollup.rows.filter(row => row.status === "reportable"), [rollup]);
  // The threshold source holds the IRS wording and a URL; show the wording and make the URL a link.
  const [thresholdText, thresholdUrl] = useMemo(() => {
    const match = rollup.threshold.source.match(/^(.*?)\s*(https?:\/\/\S+)\s*$/);
    return match ? [match[1], match[2]] : [rollup.threshold.source, null];
  }, [rollup.threshold.source]);
  const notReportableRows = useMemo(() => rollup.rows.filter(row => row.status !== "reportable"), [rollup]);

  useEffect(() => {
    // The checkbox edits the hand-kept flag only; uploaded W-9s are shown separately.
    const manual = new Map(profiles.map(profile => [profile.vendorKey, profile.w9OnFile]));
    // eslint-disable-next-line react-hooks/set-state-in-effect -- rebuilds the editable drafts when the rollup or saved profiles change
    setDrafts(Object.fromEntries(rollup.rows.map(row => [row.vendorKey, {
      w9: manual.get(row.vendorKey) || false,
      last4: row.tinLast4 || "",
    }])));
  }, [rollup, profiles]);

  const save = async (vendorKey: string) => {
    const draft = drafts[vendorKey] || { w9: false, last4: "" };
    const tin = tinLast4OrReject(draft.last4);
    if (!tin.ok) {
      setNote(tin.reason);
      return;
    }
    setSaving(true);
    const { createClient } = await import("@/lib/supabase/client");
    const supabase = createClient();
    const user = supabase ? (await supabase.auth.getUser()).data.user : null;
    if (!supabase || !user) {
      setNote("Sign in to save a W-9 flag.");
      setSaving(false);
      return;
    }
    const { error } = await supabase.from("vendor_tax_profiles").upsert({
      user_id: user.id,
      vendor_key: vendorKey,
      w9_on_file: draft.w9,
      tin_last4: tin.last4,
      updated_at: new Date().toISOString(),
    }, { onConflict: "user_id,vendor_key" });
    if (error) {
      console.error("Could not save vendor tax profile:", error);
      setNote(FEATURE_UNAVAILABLE);
    } else {
      setProfiles(prev => {
        const existing = prev.find(profile => profile.vendorKey === vendorKey);
        const rest = prev.filter(profile => profile.vendorKey !== vendorKey);
        return [...rest, { vendorKey, w9OnFile: draft.w9, tinLast4: tin.last4, exemptReason: existing?.exemptReason ?? null }];
      });
      setNote("Saved. Only the last 4 digits were stored.");
    }
    setSaving(false);
  };

  // Marks a vendor as needing no 1099-NEC, or clears the mark when reason is null.
  // Only exempt_reason is written, so the W-9 flag and TIN digits are left as they are.
  const saveExemption = async (vendorKey: string, reason: NecExemptReason | null) => {
    setSaving(true);
    const { createClient } = await import("@/lib/supabase/client");
    const supabase = createClient();
    const user = supabase ? (await supabase.auth.getUser()).data.user : null;
    if (!supabase || !user) {
      setNote("Sign in to save this.");
      setSaving(false);
      return;
    }
    const { error } = await supabase.from("vendor_tax_profiles").upsert({
      user_id: user.id,
      vendor_key: vendorKey,
      exempt_reason: reason,
      updated_at: new Date().toISOString(),
    }, { onConflict: "user_id,vendor_key" });
    if (error) {
      console.error("Could not save the 1099 exemption:", error);
      setNote(FEATURE_UNAVAILABLE);
    } else {
      setProfiles(prev => {
        const existing = prev.find(profile => profile.vendorKey === vendorKey);
        const rest = prev.filter(profile => profile.vendorKey !== vendorKey);
        return [...rest, { vendorKey, w9OnFile: existing?.w9OnFile ?? false, tinLast4: existing?.tinLast4 ?? null, exemptReason: reason }];
      });
      setNote(reason ? "Saved. This vendor is now listed under Not reportable and left out of the W-9 warning." : "Saved. This vendor is back in the reportable list.");
    }
    setSaving(false);
  };

  // What was paid to this vendor, so the host can tell who it is and what it was for.
  const paymentsList = (row: VendorRollupRow) => (
    <details className="text-sm">
      <summary className="cursor-pointer text-xs font-medium text-teal-800">
        See the {row.payments.length} {row.payments.length === 1 ? "payment" : "payments"} ({formatCurrency(row.amount + row.excludedAmount)})
      </summary>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full text-xs text-left">
          <thead>
            <tr className="text-gray-500">
              <th className="py-1 pr-3 font-medium">Date</th>
              <th className="py-1 pr-3 font-medium text-right">Amount</th>
              <th className="py-1 pr-3 font-medium">Category</th>
              <th className="py-1 font-medium">Description</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {row.payments.map((payment, index) => (
              <tr key={payment.id ?? index} className="align-top">
                <td className="py-1.5 pr-3 whitespace-nowrap">{payment.date.slice(0, 10)}</td>
                <td className="py-1.5 pr-3 text-right whitespace-nowrap">{formatCurrency(payment.amount)}</td>
                <td className="py-1.5 pr-3">{UTILITY_LABELS[payment.category] ?? payment.category}</td>
                <td className="py-1.5 text-gray-700">{[payment.description, payment.notes].filter(Boolean).join(" · ") || "No description"}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-2 text-xs text-gray-500">
          If a payment is in the wrong place, fix or delete it on the <Link href="/dashboard/expenses" className="underline">Expenses page</Link>.
        </p>
      </div>
    </details>
  );

  const likelyNonVendor = (row: VendorRollupRow) => {
    const hint = describeLikelyNonVendor(row.vendorName);
    if (!hint || row.status === "marked_exempt") return null;
    return (
      <p className="text-xs text-blue-900 bg-blue-50 border border-blue-200 rounded-lg px-3 py-2">
        {hint.text} Open the payments to check. If that is right, choose “{NEC_EXEMPT_REASON_LABELS[hint.reason]}” below.
      </p>
    );
  };

  const exemptSelect = (row: VendorRollupRow) => (
    <label className="text-xs text-gray-600 block">
      No 1099-NEC needed because
      <select
        value={row.exemptReason ?? ""}
        disabled={saving || !exemptionsAvailable}
        onChange={e => saveExemption(row.vendorKey, isNecExemptReason(e.target.value) ? e.target.value : null)}
        className="mt-1 block w-full sm:w-72 px-3 py-2 text-sm border border-gray-200 rounded-lg bg-white"
      >
        <option value="">A 1099-NEC may be needed</option>
        {NEC_EXEMPT_REASONS.map(reason => <option key={reason} value={reason}>{NEC_EXEMPT_REASON_LABELS[reason]}</option>)}
      </select>
    </label>
  );

  const openDialog = (vendorKey: string, vendorName: string) =>
    setDialog({ vendorKey, vendorName, email: "", busy: false, error: null, link: null, emailSent: false, copied: false });

  const sendRequest = async () => {
    if (!dialog) return;
    setDialog({ ...dialog, busy: true, error: null });
    try {
      const res = await fetch("/api/nec/w9-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          vendor_key: dialog.vendorKey,
          vendor_name: dialog.vendorName,
          ...(dialog.email.trim() ? { vendor_email: dialog.email.trim() } : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setDialog(prev => prev && { ...prev, busy: false, error: typeof data.error === "string" ? data.error : FEATURE_UNAVAILABLE });
        return;
      }
      setDialog(prev => prev && { ...prev, busy: false, link: data.link as string, emailSent: Boolean(data.emailSent) });
      await loadRequests();
    } catch (error) {
      console.error("Could not create W-9 request:", error);
      setDialog(prev => prev && { ...prev, busy: false, error: FEATURE_UNAVAILABLE });
    }
  };

  const copyLink = async () => {
    if (!dialog?.link) return;
    try {
      await navigator.clipboard.writeText(dialog.link);
      setDialog(prev => prev && { ...prev, copied: true });
    } catch {
      setDialog(prev => prev && { ...prev, error: "Could not copy. Select the link and copy it by hand." });
    }
  };

  const cancelRequest = async (requestId: string) => {
    try {
      const res = await fetch(`/api/nec/w9-requests/${requestId}`, { method: "DELETE" });
      if (!res.ok) throw new Error(`status ${res.status}`);
      setNote("W-9 request cancelled. The old link no longer works.");
      await loadRequests();
    } catch (error) {
      console.error("Could not cancel W-9 request:", error);
      setNote(FEATURE_UNAVAILABLE);
    }
  };

  const viewW9 = async (requestId: string) => {
    // Open the tab first so the browser treats it as a click, then point it at the 60-second link.
    const tab = window.open("", "_blank");
    if (tab) tab.opener = null;
    try {
      const res = await fetch(`/api/nec/w9-requests/${requestId}/file`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok || typeof data.url !== "string") throw new Error(`status ${res.status}`);
      if (tab) tab.location.href = data.url;
      else window.location.href = data.url;
    } catch (error) {
      tab?.close();
      console.error("Could not open W-9:", error);
      setNote("Could not open that W-9. Try again.");
    }
  };

  return (
    <div className="space-y-6 sm:space-y-8">
      <PageHeader
        title="1099-NEC"
        subtitle={
          <>
            1099-NEC vendor rollup. Paid expenses grouped by vendor for {year}. HostFi does not file Form 1099-NEC.
          </>
        }
        actions={
          <>
          <label htmlFor="nec-year" className="text-sm text-gray-600">Tax year</label>
          <select id="nec-year" value={year} onChange={e => setYear(Number(e.target.value))} className="px-3 py-2 text-sm border border-gray-200 rounded-lg">
            {years.map(value => <option key={value} value={value}>{value}</option>)}
          </select>
          <button
            type="button"
            onClick={() => downloadFile(necRollupCsv(rollup), `hostfi-1099-nec-${year}.csv`, "text/csv")}
            disabled={rollup.rows.length === 0}
            className="px-3 py-2 text-sm font-medium border border-gray-200 rounded-lg disabled:opacity-40"
          >
            Export CSV
          </button>
          </>
        }
      />

      <p className="text-sm text-gray-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
        <span className="block">
          {thresholdText}
          {thresholdUrl && <> (<a href={thresholdUrl} target="_blank" rel="noopener noreferrer" className="underline">IRS instructions</a>)</>}
        </span>
        <span className="block mt-1">
          Backup withholding still requires a form at any amount. Mortgage interest, taxes, rent, insurance and utilities are kept out of the list below automatically. For a corporation, a vendor you paid by card, or anyone else who needs no 1099-NEC, choose a reason on their card. Confirm with your CPA.
        </span>
        <span className="block mt-1">
          Enter the last 4 digits of a TIN if you want them on the worksheet. Do not paste a full SSN or EIN.
        </span>
      </p>

      {missingW9.length > 0 && (
        <p className="text-sm text-amber-900 bg-amber-50 border border-amber-300 rounded-lg px-3 py-2 flex items-start gap-2" role="status">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
          <span>
            {missingW9.length} {missingW9.length === 1 ? "payee was" : "payees were"} paid {formatCurrency(rollup.threshold.amount ?? 0)} or more in {year} and {missingW9.length === 1 ? "has" : "have"} no W-9 on file. Open each one below to see what was paid, then either request a W-9 or choose why no 1099-NEC is needed. Names that look like bank descriptions (ACH, deposit, payment) are usually transfers, not vendors.
          </span>
        </p>
      )}

      {note && <p className="text-sm text-gray-700 bg-gray-50 border border-gray-200 rounded-lg px-3 py-2">{note}</p>}

      {loading ? (
        <p className="text-sm text-gray-500">Loading expenses…</p>
      ) : rollup.rows.length === 0 ? (
        <p className="text-sm text-gray-600 bg-white border border-gray-200 rounded-xl p-6">
          No paid expenses with a vendor name for {year}. Pending and scheduled bills are not included. This page does not add sample vendors.
        </p>
      ) : (
        <div className="space-y-4">
          {reportableRows.length === 0 && (
            <p className="text-sm text-gray-600 bg-white border border-gray-200 rounded-xl p-6">
              No vendor needs a 1099-NEC review for {year}. See Not reportable below for what was left out.
            </p>
          )}
          {reportableRows.map(row => {
            const draft = drafts[row.vendorKey] || { w9: false, last4: row.tinLast4 || "" };
            const w9 = w9ByVendor.get(row.vendorKey) || { kind: "none" as const };
            const missing = row.atOrOverThreshold === true && !row.w9OnFile;
            return (
              <section key={row.vendorKey} className="bg-white border border-gray-200 rounded-xl p-5 space-y-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h2 className="text-lg font-semibold text-gray-900">{row.vendorName}</h2>
                  <p className={`text-sm font-medium ${row.atOrOverThreshold ? "text-amber-700" : "text-gray-600"}`}>
                    {formatCurrency(row.amount)}
                    {row.atOrOverThreshold === true && " · at or over the reporting threshold"}
                    {row.atOrOverThreshold === false && " · under the reporting threshold"}
                    {row.atOrOverThreshold === null && " · threshold for this year is not hardcoded"}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  {w9.kind === "received" && (
                    <span className="inline-flex items-center gap-1 text-teal-800">
                      <CheckCircle2 className="w-4 h-4" aria-hidden="true" /> W-9 on file {shortDate(w9.date)}
                    </span>
                  )}
                  {w9.kind === "requested" && (
                    <span className="text-gray-700">
                      W-9 requested {shortDate(w9.date)}{w9.expired ? " (link expired)" : ""}
                    </span>
                  )}
                  {w9.kind === "none" && row.w9OnFile && <span className="text-gray-700">W-9 marked on file</span>}
                  {w9.kind === "none" && !row.w9OnFile && <span className="text-gray-500">No W-9</span>}
                  {missing && (
                    <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-900 bg-amber-100 border border-amber-300 rounded-full px-2 py-0.5">
                      <AlertTriangle className="w-3 h-3" aria-hidden="true" /> W-9 needed
                    </span>
                  )}
                  <button type="button" onClick={() => openDialog(row.vendorKey, row.vendorName)} className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium border border-gray-200 rounded-lg min-h-9">
                    <Send className="w-3 h-3" aria-hidden="true" /> {w9.kind === "requested" ? "Request again" : "Request W-9"}
                  </button>
                  {w9.kind === "requested" && !w9.expired && (
                    <button type="button" onClick={() => cancelRequest(w9.requestId)} className="px-3 py-1.5 text-xs font-medium text-gray-600 border border-gray-200 rounded-lg min-h-9">
                      Cancel request
                    </button>
                  )}
                  {w9.kind === "received" && (
                    <button type="button" onClick={() => viewW9(w9.requestId)} className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium border border-gray-200 rounded-lg min-h-9">
                      <FileText className="w-3 h-3" aria-hidden="true" /> View W-9
                    </button>
                  )}
                </div>
                <p className="text-xs text-gray-500">{row.expenseCount} paid {row.expenseCount === 1 ? "expense" : "expenses"} · {row.categories.map(category => UTILITY_LABELS[category] ?? category).join(", ") || "no category"}</p>
                {likelyNonVendor(row)}
                {paymentsList(row)}
                <div className="flex flex-wrap items-end gap-3">
                  <label className="text-xs text-gray-600 inline-flex items-center gap-2 min-h-11">
                    <input
                      type="checkbox"
                      checked={draft.w9}
                      onChange={e => setDrafts(prev => ({ ...prev, [row.vendorKey]: { ...draft, w9: e.target.checked } }))}
                    />
                    W-9 on file (mark by hand)
                  </label>
                  <label className="text-xs text-gray-600 block">
                    TIN last 4
                    <input
                      inputMode="numeric"
                      autoComplete="off"
                      value={draft.last4}
                      onChange={e => {
                        const digits = e.target.value.replace(/\D/g, "");
                        if (digits.length > 4) {
                          setNote("Enter only the last 4 digits. HostFi does not store a full TIN.");
                          return;
                        }
                        setDrafts(prev => ({ ...prev, [row.vendorKey]: { ...draft, last4: digits } }));
                      }}
                      className="mt-1 w-28 px-3 py-2 text-sm border border-gray-200 rounded-lg"
                      placeholder="4 digits"
                    />
                  </label>
                  <button type="button" onClick={() => save(row.vendorKey)} disabled={saving} className="px-3 py-2 text-sm font-medium text-white bg-gray-900 rounded-lg disabled:opacity-50">
                    Save
                  </button>
                </div>
                {exemptSelect(row)}
              </section>
            );
          })}

          {notReportableRows.length > 0 && (
            <details className="bg-white border border-gray-200 rounded-xl">
              <summary className="cursor-pointer px-5 py-4 text-sm font-semibold text-gray-900">
                Not reportable ({notReportableRows.length})
              </summary>
              <div className="px-5 pb-5 space-y-4">
                <p className="text-xs text-gray-600">
                  These vendors are left out of the W-9 warning and the CPA package open items. They still appear in the CSV with the reason. This is guidance, not tax advice.
                </p>
                {!exemptionsAvailable && (
                  <p className="text-xs text-amber-800">Marking a vendor needs a database update that has not been applied yet.</p>
                )}
                <ul className="divide-y divide-gray-100">
                  {notReportableRows.map(row => (
                    <li key={row.vendorKey} className="py-3 space-y-2">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <span className="text-sm font-medium text-gray-900">{row.vendorName}</span>
                        <span className="text-sm text-gray-600">{formatCurrency(row.status === "category_excluded" ? row.excludedAmount : row.amount + row.excludedAmount)}</span>
                      </div>
                      {row.status === "category_excluded" ? (
                        <p className="text-xs text-gray-600">
                          {row.excludedCategories.map(category => UTILITY_LABELS[category] ?? category).join(", ")} payments are not nonemployee compensation, so no 1099-NEC.
                          {row.excludedCategories.includes("mortgage_interest") || row.excludedCategories.includes("mortgage")
                            ? " Your lender reports mortgage interest to you on Form 1098."
                            : ""}
                          {row.excludedCategories.includes("rent")
                            ? " Rent can need Form 1099-MISC instead. Ask your CPA."
                            : ""}
                        </p>
                      ) : (
                        <>
                          <p className="text-xs text-gray-600">Marked: {row.exemptReason ? NEC_EXEMPT_REASON_LABELS[row.exemptReason] : ""}.</p>
                          {paymentsList(row)}
                          {exemptSelect(row)}
                        </>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            </details>
          )}
        </div>
      )}

      {dialog && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40" onClick={() => setDialog(null)}>
          <div role="dialog" aria-modal="true" aria-labelledby="w9-dialog-title" className="bg-white rounded-t-2xl sm:rounded-2xl shadow-xl w-full sm:max-w-md max-h-[90vh] overflow-y-auto p-5 space-y-4" onClick={e => e.stopPropagation()}>
            <h2 id="w9-dialog-title" className="text-lg font-semibold text-gray-900">Request a W-9 from {dialog.vendorName}</h2>
            {!dialog.link ? (
              <>
                <p className="text-sm text-gray-600">
                  The vendor gets a private link to upload their completed W-9. They never type a tax ID into HostFi. Add their email to send the link, or leave it blank and copy the link yourself.
                </p>
                <label className="text-sm text-gray-700 block">
                  Vendor email (optional)
                  <input
                    type="email"
                    autoComplete="off"
                    value={dialog.email}
                    onChange={e => setDialog({ ...dialog, email: e.target.value })}
                    className="mt-1 w-full px-3 py-2 text-sm border border-gray-200 rounded-lg"
                    placeholder="vendor@example.com"
                  />
                </label>
                {dialog.error && <p className="text-sm text-red-700" role="alert">{dialog.error}</p>}
                <div className="flex justify-end gap-2">
                  <button type="button" onClick={() => setDialog(null)} className="px-3 py-2 text-sm font-medium border border-gray-200 rounded-lg">Cancel</button>
                  <button type="button" onClick={sendRequest} disabled={dialog.busy} className="px-3 py-2 text-sm font-medium text-white bg-gray-900 rounded-lg disabled:opacity-50">
                    {dialog.busy ? "Creating…" : dialog.email.trim() ? "Create and email link" : "Create link"}
                  </button>
                </div>
              </>
            ) : (
              <>
                <p className="text-sm text-gray-700">
                  {dialog.email.trim()
                    ? dialog.emailSent ? `We emailed this link to ${dialog.email.trim()}.` : "We could not send the email. Copy the link and send it yourself."
                    : "Copy this link and send it to the vendor."}{" "}
                  It works for 30 days and for one upload. This is the only time the link is shown; requesting again makes a new link and cancels this one.
                </p>
                <input readOnly value={dialog.link} aria-label="W-9 upload link" onFocus={e => e.currentTarget.select()} className="w-full px-3 py-2 text-xs border border-gray-200 rounded-lg bg-gray-50" />
                {dialog.error && <p className="text-sm text-red-700" role="alert">{dialog.error}</p>}
                <div className="flex justify-end gap-2">
                  <button type="button" onClick={copyLink} className="inline-flex items-center gap-1 px-3 py-2 text-sm font-medium border border-gray-200 rounded-lg">
                    <Copy className="w-4 h-4" aria-hidden="true" /> {dialog.copied ? "Copied" : "Copy link"}
                  </button>
                  <button type="button" onClick={() => setDialog(null)} className="px-3 py-2 text-sm font-medium text-white bg-gray-900 rounded-lg">Done</button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {rollup.unassignedCount > 0 && (
        <p className="text-sm text-gray-600">
          {formatCurrency(rollup.unassignedAmount)} across {rollup.unassignedCount} paid {rollup.unassignedCount === 1 ? "expense" : "expenses"} has no vendor name, so it is left off the filing worksheet.
        </p>
      )}
    </div>
  );
}
