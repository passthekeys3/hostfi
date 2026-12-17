"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { PropertyPermit } from "@/lib/types";

/** Loads the signed-in user's permits from /api/permits. */
export function usePermits() {
  const [permits, setPermits] = useState<PropertyPermit[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);

  const load = useCallback(async (): Promise<{ rows: PropertyPermit[] } | { error: string }> => {
    try {
      const res = await fetch("/api/permits");
      const body = await res.json().catch(() => ({}));
      if (!res.ok) return { error: typeof body.error === "string" ? body.error : "Could not load your permits." };
      const rows = (body.permits as PropertyPermit[]) ?? [];
      return { rows: rows.map(row => ({ ...row, renewal_fee: row.renewal_fee === null ? null : Number(row.renewal_fee) })) };
    } catch {
      return { error: "Could not load your permits." };
    }
  }, []);

  const apply = useCallback((mine: number, result: Awaited<ReturnType<typeof load>>) => {
    if (mine !== seq.current) return;
    if ("error" in result) setError(result.error);
    else {
      setPermits(result.rows);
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

  return { permits, loading, error, refresh };
}
