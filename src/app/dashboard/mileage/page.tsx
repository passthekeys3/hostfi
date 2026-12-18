"use client";

import { useMemo, useState } from "react";
import { TripForm, emptyTripForm, formFromTrip, type TripFormValues } from "@/components/mileage/TripForm";
import { selectableProperties } from "@/lib/property-status";
import { PageHeader } from "@/components/page-header";
import { useDashboardData } from "@/hooks/useDashboardData";
import { useMileageTrips } from "@/hooks/useMileageTrips";
import { downloadFile } from "@/lib/tax-export";
import { formatCurrency } from "@/lib/utils";
import {
  STANDARD_RATE_NOTE,
  estimatedRateMessage,
  formatYearMileageRate,
  latestTripDate,
  mileageCsv,
  mileageForYear,
  tripMiles,
  tripsInYear,
} from "@/lib/mileage";
import { CPA_NOTE, localDateString } from "@/lib/str-loophole";
import type { MileageTrip } from "@/lib/types";

const milesText = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 1 });

export default function MileagePage() {
  const { properties, loading: dataLoading } = useDashboardData();
  const { trips, loading: tripsLoading, error: tripsError, refresh } = useMileageTrips();

  const maxDate = latestTripDate();
  const currentYear = new Date().getFullYear();
  const [year, setYear] = useState(currentYear);
  const [editing, setEditing] = useState<TripFormValues | null>(null);
  const [formKey, setFormKey] = useState(0);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const taxProperties = useMemo(() => properties.filter(p => p.property_type !== "primary"), [properties]);
  const propertyNames = useMemo(() => Object.fromEntries(properties.map(p => [p.id, p.name])), [properties]);

  const years = useMemo(() => {
    let first = currentYear - 2;
    for (const t of trips) {
      const y = Number(t.trip_date.slice(0, 4));
      if (y && y < first) first = y;
    }
    const list: number[] = [];
    for (let y = currentYear; y >= first; y--) list.push(y);
    return list;
  }, [trips, currentYear]);

  const yearTrips = useMemo(() => tripsInYear(trips, year), [trips, year]);
  const summary = useMemo(() => mileageForYear(trips, year), [trips, year]);

  const loading = dataLoading || tripsLoading;
  const today = localDateString();

  const submit = async (values: TripFormValues) => {
    setSaving(true);
    setFormError(null);
    const payload = {
      property_id: values.property_id || null,
      trip_date: values.trip_date,
      purpose: values.purpose,
      start_location: values.start_location || null,
      end_location: values.end_location || null,
      miles: Number(values.miles),
      round_trip: values.round_trip,
    };
    try {
      const res = await fetch(values.id ? `/api/mileage/${values.id}` : "/api/mileage", {
        method: values.id ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFormError(typeof body.error === "string" ? body.error : "Could not save the trip.");
      } else {
        await refresh();
        setNote(values.id ? "Saved your changes." : "Trip logged.");
        setEditing(null);
        // Remount the form so the quick-add starts empty again.
        setFormKey(k => k + 1);
      }
    } catch {
      setFormError("Could not save the trip. Check your connection and try again.");
    }
    setSaving(false);
  };

  const remove = async (trip: MileageTrip) => {
    if (!window.confirm(`Delete the ${milesText(trip.miles)} mile trip on ${trip.trip_date}?`)) return;
    const res = await fetch(`/api/mileage/${trip.id}`, { method: "DELETE" });
    if (res.ok) {
      await refresh();
      setNote("Trip deleted.");
    } else {
      setNote("Could not delete the trip.");
    }
  };

  const rows = taxProperties
    .map(p => ({ property: p, entry: summary.byProperty[p.id] }))
    .filter(r => r.entry);
  // Trips on a property that is no longer a Schedule E property (for example a primary residence).
  const otherIds = Object.keys(summary.byProperty).filter(id => !taxProperties.some(p => p.id === id));

  return (
    <div className="space-y-6 sm:space-y-8">
      <PageHeader
        title="Mileage log"
        subtitle="Driving to and from your rentals is deductible. Log each trip and HostFi adds the standard mileage deduction to Schedule E line 6."
        actions={
          <>
            <label htmlFor="mileage-year" className="text-sm text-gray-600">Year</label>
            <select id="mileage-year" value={year} onChange={e => setYear(Number(e.target.value))} className="px-3 py-2 text-sm border border-gray-200 rounded-lg">
              {years.map(value => <option key={value} value={value}>{value}</option>)}
            </select>
          </>
        }
      />

      <p className="text-sm text-gray-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
        {STANDARD_RATE_NOTE} {CPA_NOTE}
      </p>

      {tripsError && <p role="alert" className="text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">{tripsError}</p>}
      {note && <p className="text-sm text-gray-700 bg-gray-50 border border-gray-200 rounded-lg px-3 py-2">{note}</p>}

      <TripForm
        // Remount once properties load so the Property select defaults to the first one.
        key={editing ? `edit-${editing.id}-${formKey}` : `new-${formKey}-${dataLoading ? "loading" : "ready"}`}
        initial={editing ?? emptyTripForm(selectableProperties(taxProperties)[0]?.id ?? "", today)}
        properties={taxProperties}
        maxDate={maxDate}
        saving={saving}
        error={formError}
        onSubmit={submit}
        onCancel={editing ? () => { setEditing(null); setFormError(null); setFormKey(k => k + 1); } : undefined}
      />

      <section className="bg-white border border-gray-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-lg font-semibold text-gray-900">Totals for {year}</h2>
          <span className="text-xs text-gray-500">
            IRS standard mileage rate: {formatYearMileageRate(summary.rate)}{summary.rate.estimated ? " (estimated)" : ""}
          </span>
        </div>
        {summary.rate.estimated && (
          <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">{estimatedRateMessage(summary.rate)}</p>
        )}
        {loading ? (
          <p className="text-sm text-gray-500">Loading your mileage…</p>
        ) : yearTrips.length === 0 ? (
          <p className="text-sm text-gray-600">No trips logged for {year} yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-[10px] uppercase tracking-wider text-gray-500 border-b border-gray-200">
                  <th className="py-2 pr-3">Property</th>
                  <th className="py-2 pr-3 text-right">Trips</th>
                  <th className="py-2 pr-3 text-right">Miles</th>
                  <th className="py-2 text-right">Deduction (line 6)</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(({ property, entry }) => (
                  <tr key={property.id} className="border-b border-gray-100">
                    <td className="py-2 pr-3">{property.name}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{entry.trips}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{milesText(entry.miles)}</td>
                    <td className="py-2 text-right tabular-nums font-medium">{formatCurrency(entry.deduction)}</td>
                  </tr>
                ))}
                {otherIds.map(id => (
                  <tr key={id} className="border-b border-gray-100">
                    <td className="py-2 pr-3">
                      {propertyNames[id] ?? "Unknown property"}
                      <span className="block text-xs text-gray-500">Not on Schedule E (primary residence), not deducted</span>
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums">{summary.byProperty[id].trips}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{milesText(summary.byProperty[id].miles)}</td>
                    <td className="py-2 text-right tabular-nums text-gray-500">—</td>
                  </tr>
                ))}
                {summary.unassigned.trips > 0 && (
                  <tr className="border-b border-gray-100">
                    <td className="py-2 pr-3">
                      Unassigned
                      <span className="block text-xs text-gray-500">Not deducted. Edit these trips to pick a property.</span>
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums">{summary.unassigned.trips}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{milesText(summary.unassigned.miles)}</td>
                    <td className="py-2 text-right tabular-nums text-gray-500">—</td>
                  </tr>
                )}
                <tr className="font-semibold">
                  <td className="py-2 pr-3">Total deduction</td>
                  <td className="py-2 pr-3" />
                  <td className="py-2 pr-3 text-right tabular-nums">{milesText(summary.totalMiles)}</td>
                  <td className="py-2 text-right tabular-nums">{formatCurrency(rows.reduce((sum, r) => sum + r.entry.deduction, 0))}</td>
                </tr>
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="bg-white border border-gray-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold text-gray-900">Trips in {year}</h2>
          <button
            type="button"
            onClick={() => downloadFile(mileageCsv(yearTrips, propertyNames, year), `hostfi-mileage-log-${year}.csv`, "text/csv")}
            disabled={yearTrips.length === 0}
            className="px-3 py-2 text-sm font-medium border border-gray-200 rounded-lg disabled:opacity-40"
          >
            Export CSV
          </button>
        </div>
        {loading ? (
          <p className="text-sm text-gray-500">Loading your trips…</p>
        ) : yearTrips.length === 0 ? (
          <p className="text-sm text-gray-600">No trips logged for {year} yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-[10px] uppercase tracking-wider text-gray-500 border-b border-gray-200">
                  <th className="py-2 pr-3">Date</th>
                  <th className="py-2 pr-3">Property</th>
                  <th className="py-2 pr-3">Purpose</th>
                  <th className="py-2 pr-3">Route</th>
                  <th className="py-2 pr-3 text-right">Miles</th>
                  <th className="py-2"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {yearTrips.map(trip => (
                  <tr key={trip.id} className="border-b border-gray-100 align-top">
                    <td className="py-2 pr-3 whitespace-nowrap">{trip.trip_date}</td>
                    <td className="py-2 pr-3">{trip.property_id ? (propertyNames[trip.property_id] ?? "Unknown property") : "Unassigned"}</td>
                    <td className="py-2 pr-3">{trip.purpose}</td>
                    <td className="py-2 pr-3 text-gray-600">
                      {[trip.start_location, trip.end_location].filter(Boolean).join(" to ")}
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums whitespace-nowrap">
                      {milesText(tripMiles(trip))}
                      {trip.round_trip && <span className="block text-xs text-gray-500">round trip</span>}
                    </td>
                    <td className="py-2 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => { setEditing(formFromTrip(trip)); setFormKey(k => k + 1); setFormError(null); window.scrollTo({ top: 0, behavior: "smooth" }); }}
                        className="text-xs font-medium text-gray-700 underline mr-3"
                      >
                        Edit
                      </button>
                      <button type="button" onClick={() => remove(trip)} className="text-xs font-medium text-rose-700 underline">Delete</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
