"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { MileageTrip } from "@/lib/types";

/** Loads the signed-in user's mileage log from /api/mileage. */
export function useMileageTrips() {
  const [trips, setTrips] = useState<MileageTrip[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);

  const load = useCallback(async (): Promise<{ rows: MileageTrip[] } | { error: string }> => {
    try {
      const res = await fetch("/api/mileage");
      const body = await res.json().catch(() => ({}));
      if (!res.ok) return { error: typeof body.error === "string" ? body.error : "Could not load your mileage log." };
      const rows = (body.trips as MileageTrip[]) ?? [];
      return { rows: rows.map(row => ({ ...row, miles: Number(row.miles) })) };
    } catch {
      return { error: "Could not load your mileage log." };
    }
  }, []);

  const apply = useCallback((mine: number, result: Awaited<ReturnType<typeof load>>) => {
    if (mine !== seq.current) return;
    if ("error" in result) setError(result.error);
    else {
      setTrips(result.rows);
      setError(null);
    }
    setLoading(false);
  }, []);

  const refresh = useCallback(async () => {
    const mine = ++seq.current;
    apply(mine, await load());
  }, [load, apply]);

  useEffect(() => {
    const seqRef = seq;
    const mine = ++seqRef.current;
    void load().then(result => apply(mine, result));
    return () => { seqRef.current++; };
  }, [load, apply]);

  return { trips, loading, error, refresh };
}
