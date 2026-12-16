"use client";

import { useMemo, useState } from "react";
import { Timer } from "lucide-react";
import { UpgradeGate } from "@/components/upgrade-gate";
import { HoursForm, emptyHoursForm, formFromEntry, type HoursFormValues } from "@/components/str-tracker/HoursForm";
import { useDashboardData } from "@/hooks/useDashboardData";
import { useParticipationHours } from "@/hooks/useParticipationHours";
import { downloadFile } from "@/lib/tax-export";
import {
  CATEGORY_LABELS,
  CPA_NOTE,
  PERSON_LABELS,
  loopholeStatus,
  materialParticipationTests,
  participationCsv,
  participationSummary,
  repsProgress,
  stayClassification,
  todayString,
  yearStay,
  type LoopholeVerdict,
  type MaterialTest,
  type RepsPerson,
} from "@/lib/str-loophole";
import type { ParticipationEntry } from "@/lib/types";

const VERDICT_STYLES: Record<LoopholeVerdict, string> = {
  likely_non_passive: "bg-emerald-50 text-emerald-800 border-emerald-200",
  conditional: "bg-amber-50 text-amber-800 border-amber-200",
  passive: "bg-gray-100 text-gray-800 border-gray-200",
  unknown: "bg-gray-50 text-gray-600 border-gray-200",
};

const hoursText = (n: number) => `${n.toLocaleString("en-US", { maximumFractionDigits: 2 })} h`;

function TestResult({ test }: { test: MaterialTest }) {
  const met = test.status === "met";
  return (
    <div className="border border-gray-200 rounded-lg p-3 space-y-1">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-medium text-gray-900">{test.label}</p>
        <span className={`text-xs font-semibold px-2 py-0.5 rounded-full border ${met ? "bg-emerald-50 text-emerald-800 border-emerald-200" : "bg-gray-50 text-gray-700 border-gray-200"}`}>
          {met ? "Met" : "Not met"}
        </span>
      </div>
      <p className="text-xs text-gray-600">{test.explanation}</p>
      {!met && test.hoursNeeded > 0 && (
        <p className="text-xs text-gray-700">{hoursText(test.hoursNeeded)} more needed.</p>
      )}
      {test.caution && <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-1">{test.caution}</p>}
    </div>
  );
}

function RepsBar({ label, person }: { label: string; person: RepsPerson }) {
  return (
    <div className="space-y-1">
      <div className="flex justify-between text-sm">
        <span className="font-medium text-gray-900">{label}</span>
        <span className="tabular-nums text-gray-700">{hoursText(person.hours)} of {person.target} h{person.met ? " (reached)" : ""}</span>
      </div>
      <div
        className="h-2 bg-gray-100 rounded-full overflow-hidden"
        role="progressbar"
        aria-label={`${label} progress toward ${person.target} hours`}
        aria-valuemin={0}
        aria-valuemax={person.target}
        aria-valuenow={Math.min(person.hours, person.target)}
      >
        <div className={`h-full ${person.met ? "bg-emerald-600" : "bg-teal-600"}`} style={{ width: `${person.percent}%` }} />
      </div>
      {!person.met && <p className="text-xs text-gray-500">{hoursText(person.remaining)} to go</p>}
    </div>
  );
}

function StrTrackerContent() {
  const { properties, revenue, loading: dataLoading } = useDashboardData();
  const { entries, loading: hoursLoading, error: hoursError, refresh } = useParticipationHours();

  const today = todayString();
  const currentYear = new Date().getFullYear();
  const [year, setYear] = useState(currentYear);
  const [form, setForm] = useState<HoursFormValues | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [formKey, setFormKey] = useState(0);
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [filter, setFilter] = useState("all");

  const taxProperties = useMemo(() => properties.filter(p => p.property_type !== "primary"), [properties]);
  const propertyNames = useMemo(() => Object.fromEntries(properties.map(p => [p.id, p.name])), [properties]);

  const years = useMemo(() => {
    let first = currentYear - 2;
    for (const e of entries) {
      const y = Number(e.work_date.slice(0, 4));
      if (y && y < first) first = y;
    }
    const list: number[] = [];
    for (let y = currentYear; y >= first; y--) list.push(y);
    return list;
  }, [entries, currentYear]);

  const yearEntries = useMemo(() => entries.filter(e => e.work_date.startsWith(`${year}-`)), [entries, year]);
  const visibleEntries = useMemo(
    () => yearEntries.filter(e => filter === "all" || e.property_id === filter),
    [yearEntries, filter]
  );
  const reps = useMemo(() => repsProgress(entries, year), [entries, year]);

  const cards = useMemo(
    () => taxProperties.map(property => {
      const rows = revenue
        .filter(r => r.property_id === property.id)
        .map(r => ({ nights: r.nights, check_in: r.check_in, check_out: r.check_out, payout_date: r.payout_date, date: r.date }));
      const stay = yearStay(rows, year);
      const classification = stayClassification(stay.average);
      const summary = participationSummary(entries, property.id, year);
      const tests = materialParticipationTests(summary);
      return { property, stay, classification, summary, tests, status: loopholeStatus(classification, tests) };
    }),
    [taxProperties, revenue, entries, year]
  );

  const closeForm = () => {
    setForm(null);
    setFormError(null);
  };

  const submit = async (values: HoursFormValues) => {
    setSaving(true);
    setFormError(null);
    const payload = {
      property_id: values.property_id,
      work_date: values.work_date,
      person: values.person,
      worker_name: values.person === "other" ? values.worker_name : null,
      hours: values.hours,
      category: values.category,
      description: values.description || null,
    };
    try {
      const res = await fetch(values.id ? `/api/participation/${values.id}` : "/api/participation", {
        method: values.id ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFormError(typeof body.error === "string" ? body.error : "Could not save the hours.");
      } else {
        await refresh();
        setNote(values.id ? "Saved your changes." : "Hours logged.");
        closeForm();
      }
    } catch {
      setFormError("Could not save the hours. Check your connection and try again.");
    }
    setSaving(false);
  };

  const remove = async (entry: ParticipationEntry) => {
    if (!window.confirm(`Delete ${entry.hours} h logged on ${entry.work_date}?`)) return;
    const res = await fetch(`/api/participation/${entry.id}`, { method: "DELETE" });
    if (res.ok) {
      await refresh();
      setNote("Entry deleted.");
    } else {
      setNote("Could not delete the entry.");
    }
  };

  const loading = dataLoading || hoursLoading;
  const startAdd = (propertyId?: string) => {
    setForm(emptyHoursForm(propertyId ?? taxProperties[0]?.id ?? "", today));
    setFormKey(k => k + 1);
    setFormError(null);
  };

  return (
    <div className="max-w-5xl mx-auto px-4 py-6 space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-teal-700 mb-1">
            <Timer className="w-4 h-4" aria-hidden="true" />
            <p className="text-xs font-semibold uppercase tracking-widest">Tax</p>
          </div>
          <h1 className="text-2xl font-bold text-gray-900">STR tax tracker</h1>
          <p className="text-sm text-gray-600 mt-1 max-w-2xl">
            If a property&apos;s average guest stay is 7 nights or less, it is not a &quot;rental activity&quot; for the passive loss rules. If you also materially participate, its losses can be non-passive. Log your hours as you work: this log is your evidence.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="str-year" className="text-sm text-gray-600">Year</label>
          <select id="str-year" value={year} onChange={e => setYear(Number(e.target.value))} className="px-3 py-2 text-sm border border-gray-200 rounded-lg">
            {years.map(value => <option key={value} value={value}>{value}</option>)}
          </select>
          <button type="button" onClick={() => startAdd()} disabled={taxProperties.length === 0} className="px-3 py-2 text-sm font-medium text-white bg-gray-900 rounded-lg disabled:opacity-40">
            Log hours
          </button>
        </div>
      </div>

      <p className="text-sm text-gray-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">{CPA_NOTE}</p>

      {hoursError && <p role="alert" className="text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">{hoursError}</p>}
      {note && <p className="text-sm text-gray-700 bg-gray-50 border border-gray-200 rounded-lg px-3 py-2">{note}</p>}

      {form && (
        <HoursForm
          key={`${form.id ?? "new"}-${formKey}`}
          initial={form}
          properties={taxProperties}
          maxDate={today}
          saving={saving}
          error={formError}
          onSubmit={submit}
          onCancel={closeForm}
        />
      )}

      <p className="text-xs text-gray-600">
        Each property is tested separately, which is the IRS default. Grouping properties into one activity is a tax election to discuss with your CPA.
      </p>

      {loading ? (
        <p className="text-sm text-gray-500">Loading your properties…</p>
      ) : taxProperties.length === 0 ? (
        <p className="text-sm text-gray-600 bg-white border border-gray-200 rounded-xl p-6">Add a rental property to start tracking.</p>
      ) : (
        cards.map(({ property, stay, classification, summary, tests, status }) => (
          <section key={property.id} className="bg-white border border-gray-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-semibold text-gray-900">{property.name}</h2>
              <span className={`text-xs font-semibold px-2.5 py-1 rounded-full border ${VERDICT_STYLES[status.verdict]}`}>{status.label}</span>
            </div>
            <p className="text-sm text-gray-700">{status.explanation}</p>

            <div className="grid md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <p className="text-xs font-semibold uppercase tracking-wider text-gray-500">Average stay in {year}</p>
                <p className="text-2xl font-bold tabular-nums">
                  {stay.average === null ? "—" : `${stay.average.toFixed(1)} nights`}
                </p>
                <p className="text-xs text-gray-500">
                  {stay.bookings} booking{stay.bookings === 1 ? "" : "s"} with nights
                  {stay.average === null && stay.allYearsAverage !== null && <> · All-years average {stay.allYearsAverage.toFixed(1)} nights (context only)</>}
                </p>
                <p className="text-sm text-gray-700">
                  <span className="font-medium">{classification.label}.</span> {classification.explanation}
                </p>
              </div>
              <div className="space-y-2">
                <p className="text-xs font-semibold uppercase tracking-wider text-gray-500">Hours in {year}</p>
                <p className="text-2xl font-bold tabular-nums">{hoursText(summary.host)}</p>
                <p className="text-xs text-gray-500">Me {hoursText(summary.self)} · Spouse {hoursText(summary.spouse)} (counted together)</p>
                <p className="text-sm text-gray-700">
                  {summary.topOther
                    ? <>Most hours by someone else: <span className="font-medium">{summary.topOther.name}</span>, {hoursText(summary.topOther.hours)}</>
                    : "No one else has logged hours."}
                </p>
              </div>
            </div>

            <div className="grid md:grid-cols-2 gap-3">
              <TestResult test={tests.test1} />
              <TestResult test={tests.test3} />
            </div>
            <button type="button" onClick={() => startAdd(property.id)} className="px-3 py-2 text-sm font-medium border border-gray-200 rounded-lg">
              Log hours for this property
            </button>
          </section>
        ))
      )}

      <section className="bg-white border border-gray-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold text-gray-900">Hours log for {year}</h2>
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="str-filter" className="text-sm text-gray-600">Property</label>
            <select id="str-filter" value={filter} onChange={e => setFilter(e.target.value)} className="px-3 py-2 text-sm border border-gray-200 rounded-lg">
              <option value="all">All properties</option>
              {taxProperties.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            <button
              type="button"
              onClick={() => downloadFile(participationCsv(visibleEntries, propertyNames), `hostfi-participation-hours-${year}.csv`, "text/csv")}
              disabled={visibleEntries.length === 0}
              className="px-3 py-2 text-sm font-medium border border-gray-200 rounded-lg disabled:opacity-40"
            >
              Export CSV
            </button>
          </div>
        </div>
        {loading ? (
          <p className="text-sm text-gray-500">Loading your log…</p>
        ) : visibleEntries.length === 0 ? (
          <p className="text-sm text-gray-600">No hours logged for {year} yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-[10px] uppercase tracking-wider text-gray-500 border-b border-gray-200">
                  <th className="py-2 pr-3">Date</th>
                  <th className="py-2 pr-3">Property</th>
                  <th className="py-2 pr-3">Who</th>
                  <th className="py-2 pr-3 text-right">Hours</th>
                  <th className="py-2 pr-3">Task</th>
                  <th className="py-2 pr-3">Notes</th>
                  <th className="py-2"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {visibleEntries.map(entry => (
                  <tr key={entry.id} className="border-b border-gray-100 align-top">
                    <td className="py-2 pr-3 whitespace-nowrap">{entry.work_date}</td>
                    <td className="py-2 pr-3">{propertyNames[entry.property_id] ?? "Unknown property"}</td>
                    <td className="py-2 pr-3">{entry.person === "other" ? entry.worker_name : PERSON_LABELS[entry.person]}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{entry.hours}</td>
                    <td className="py-2 pr-3">{CATEGORY_LABELS[entry.category]}</td>
                    <td className="py-2 pr-3 text-gray-600">{entry.description}</td>
                    <td className="py-2 whitespace-nowrap">
                      <button type="button" onClick={() => { setForm(formFromEntry(entry)); setFormKey(k => k + 1); setFormError(null); }} className="text-xs font-medium text-gray-700 underline mr-3">Edit</button>
                      <button type="button" onClick={() => remove(entry)} className="text-xs font-medium text-rose-700 underline">Delete</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="bg-white border border-gray-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-lg font-semibold text-gray-900">Real estate professional progress, {year}</h2>
          <span className="text-xs font-semibold uppercase tracking-wider text-gray-500">Information only</span>
        </div>
        <p className="text-xs text-gray-500">Hours across all properties logged in this app.</p>
        <RepsBar label="Me" person={reps.self} />
        <RepsBar label="Spouse" person={reps.spouse} />
        <ul className="list-disc pl-5 text-xs text-gray-600 space-y-1">
          {reps.notes.map(n => <li key={n}>{n}</li>)}
        </ul>
      </section>
    </div>
  );
}

export default function StrTrackerPage() {
  return (
    <UpgradeGate feature="tax-prep">
      <StrTrackerContent />
    </UpgradeGate>
  );
}
