"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ParticipationEntry } from "@/lib/types";

/** Loads the signed-in user's participation hours log from /api/participation. */
export function useParticipationHours() {
  const [entries, setEntries] = useState<ParticipationEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);

  const load = useCallback(async (): Promise<{ rows: ParticipationEntry[] } | { error: string }> => {
    try {
      const res = await fetch("/api/participation");
      const body = await res.json().catch(() => ({}));
      if (!res.ok) return { error: typeof body.error === "string" ? body.error : "Could not load your hours log." };
      const rows = (body.entries as ParticipationEntry[]) ?? [];
      return { rows: rows.map(row => ({ ...row, hours: Number(row.hours) })) };
    } catch {
      return { error: "Could not load your hours log." };
    }
  }, []);

  const apply = useCallback((mine: number, result: Awaited<ReturnType<typeof load>>) => {
    if (mine !== seq.current) return;
    if ("error" in result) setError(result.error);
    else {
      setEntries(result.rows);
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

  return { entries, loading, error, refresh };
}
