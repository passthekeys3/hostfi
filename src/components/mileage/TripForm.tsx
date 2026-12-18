"use client";

import { useState } from "react";
import { MAX_LOCATION_LENGTH, MAX_PURPOSE_LENGTH, MAX_TRIP_MILES } from "@/lib/mileage";
import type { MileageTrip, Property } from "@/lib/types";
import { selectableProperties } from "@/lib/property-status";

export interface TripFormValues {
  id?: string;
  /** Empty string means no property. */
  property_id: string;
  trip_date: string;
  purpose: string;
  start_location: string;
  end_location: string;
  miles: string;
  round_trip: boolean;
}

export function emptyTripForm(propertyId: string, today: string): TripFormValues {
  return {
    property_id: propertyId,
    trip_date: today,
    purpose: "",
    start_location: "",
    end_location: "",
    miles: "",
    round_trip: false,
  };
}

export function formFromTrip(trip: MileageTrip): TripFormValues {
  return {
    id: trip.id,
    property_id: trip.property_id ?? "",
    trip_date: trip.trip_date,
    purpose: trip.purpose,
    start_location: trip.start_location ?? "",
    end_location: trip.end_location ?? "",
    miles: String(trip.miles),
    round_trip: trip.round_trip,
  };
}

interface Props {
  initial: TripFormValues;
  properties: Property[];
  /** Latest date that can be logged (YYYY-MM-DD). */
  maxDate: string;
  saving: boolean;
  error: string | null;
  onSubmit: (values: TripFormValues) => void;
  /** Shown only when editing. */
  onCancel?: () => void;
}

const inputClass = "mt-1 w-full px-3 py-2 text-sm border border-gray-200 rounded-lg";

export function TripForm({ initial, properties, maxDate, saving, error, onSubmit, onCancel }: Props) {
  const [values, setValues] = useState<TripFormValues>(initial);

  const set = <K extends keyof TripFormValues>(key: K, value: TripFormValues[K]) =>
    setValues(prev => ({ ...prev, [key]: value }));

  const editing = Boolean(values.id);

  return (
    <form
      className="bg-white border border-gray-200 rounded-xl p-5 space-y-4"
      onSubmit={e => {
        e.preventDefault();
        onSubmit(values);
      }}
    >
      <h2 className="text-lg font-semibold text-gray-900">{editing ? "Edit trip" : "Log a trip"}</h2>
      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <label className="text-xs text-gray-600 block">
          Property
          <select value={values.property_id} onChange={e => set("property_id", e.target.value)} className={inputClass}>
            <option value="">No property (not deducted)</option>
            {selectableProperties(properties, initial.id ? initial.property_id : null).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
        <label className="text-xs text-gray-600 block">
          Date
          <input type="date" value={values.trip_date} max={maxDate} onChange={e => set("trip_date", e.target.value)} className={inputClass} required />
        </label>
        <label className="text-xs text-gray-600 block">
          Miles (one way)
          <input
            type="number"
            inputMode="decimal"
            min="0.1"
            max={MAX_TRIP_MILES}
            step="0.1"
            value={values.miles}
            onChange={e => set("miles", e.target.value)}
            className={inputClass}
            required
          />
        </label>
        <label className="text-xs text-gray-600 flex items-end gap-2 pb-2">
          <input type="checkbox" checked={values.round_trip} onChange={e => set("round_trip", e.target.checked)} className="mb-1" />
          <span className="mb-0.5">Round trip (counts the miles twice)</span>
        </label>
        <label className="text-xs text-gray-600 block sm:col-span-2">
          Purpose
          <input
            type="text"
            value={values.purpose}
            maxLength={MAX_PURPOSE_LENGTH}
            placeholder="Guest turnover, repair visit, supply run"
            onChange={e => set("purpose", e.target.value)}
            className={inputClass}
            required
          />
        </label>
        <label className="text-xs text-gray-600 block">
          From (optional)
          <input type="text" value={values.start_location} maxLength={MAX_LOCATION_LENGTH} onChange={e => set("start_location", e.target.value)} className={inputClass} />
        </label>
        <label className="text-xs text-gray-600 block">
          To (optional)
          <input type="text" value={values.end_location} maxLength={MAX_LOCATION_LENGTH} onChange={e => set("end_location", e.target.value)} className={inputClass} />
        </label>
      </div>
      {error && <p role="alert" className="text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">{error}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={saving} className="px-3 py-2 text-sm font-medium text-white bg-gray-900 rounded-lg disabled:opacity-50">
          {saving ? "Saving…" : editing ? "Save changes" : "Log trip"}
        </button>
        {editing && onCancel && (
          <button type="button" onClick={onCancel} className="px-3 py-2 text-sm font-medium border border-gray-200 rounded-lg">Cancel</button>
        )}
      </div>
    </form>
  );
}
