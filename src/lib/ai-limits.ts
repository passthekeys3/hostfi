import type { SupabaseClient } from "@supabase/supabase-js";
import { PLANS } from "@/lib/stripe";
import type { Plan } from "@/lib/feature-gates";
import type { AiFeature } from "@/lib/ai-usage";

export * from "@/lib/ai-limit-messages";

/** AI limits that reset each calendar month (UTC). */
export type LimitedFeature = "ask" | "categorize" | "email_parse";

/**
 * Usage-log features that count toward each limit. Every receipt, bill or
 * email parse also suggests a category, so each one uses an AI categorization.
 */
const COUNTED_FEATURES: Record<LimitedFeature, AiFeature[]> = {
  ask: ["ask"],
  categorize: ["categorize", "receipt_scan", "email_parse", "bill_parse"],
  email_parse: ["email_parse"],
};

const PLAN_KEYS = {
  ask: "askAiQueries",
  categorize: "aiCategorizations",
  email_parse: "emailParses",
} as const;

/** Monthly limit for a plan. PLANS uses -1 for unlimited; this returns Infinity. */
export function monthlyLimit(plan: Plan, feature: LimitedFeature): number {
  const value: number = PLANS[plan][PLAN_KEYS[feature]];
  return value < 0 ? Infinity : value;
}

/** First instant of the current calendar month in UTC. */
export function startOfMonthUtc(now: Date = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

/**
 * Calls counted against a limit so far this month, or null if the count could
 * not be read (callers treat null as "not limited", like the receipt limit).
 */
export async function countMonthlyUsage(
  db: Pick<SupabaseClient, "from">,
  userId: string,
  feature: LimitedFeature,
  now: Date = new Date()
): Promise<number | null> {
  try {
    const { count, error } = await db
      .from("ai_usage_events")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .in("feature", COUNTED_FEATURES[feature])
      .gte("created_at", startOfMonthUtc(now).toISOString());
    if (error) return null;
    return count ?? 0;
  } catch {
    return null;
  }
}

export interface LimitCheck {
  limited: boolean;
  used: number;
  limit: number;
}

/** True once `used` calls have been made and the plan allows no more. */
export function isOverLimit(used: number, limit: number): boolean {
  return limit !== Infinity && used >= limit;
}

/** Limits that stop the call outright, so each use is reserved before the call is made. */
export type ClaimedFeature = Extract<LimitedFeature, "ask" | "email_parse">;

export type ClaimResult =
  /** Go ahead. claimId is the reserved usage row (null on unlimited plans: nothing reserved). */
  | { ok: true; claimId: number | null }
  /** The plan's monthly allowance is used up. */
  | { ok: false; reason: "limit"; limit: number }
  /** The allowance could not be checked, so the call is refused rather than allowed unchecked. */
  | { ok: false; reason: "unavailable" };

/** PostgREST and Postgres codes for "function does not exist" (migration not applied yet). */
const MISSING_FUNCTION_CODES = new Set(["PGRST202", "42883"]);

type ClaimDb = Pick<SupabaseClient, "from" | "rpc">;

/**
 * Reserve one use of a monthly limit before an AI call. The database function
 * claim_ai_usage (migration 20261231_ai_usage_claim.sql) counts and reserves under a
 * per-user lock, so simultaneous requests can't all slip under the limit. Pass the
 * claimId to the AI call's usage context so recordAiUsage fills the reserved row in,
 * and call releaseAiClaim when the call fails.
 *
 * Unlike checkMonthlyLimit, a database error refuses the call (reason "unavailable").
 */
export async function claimMonthlyUse(
  db: ClaimDb | null,
  userId: string,
  plan: Plan,
  feature: ClaimedFeature,
  now: Date = new Date()
): Promise<ClaimResult> {
  const limit = monthlyLimit(plan, feature);
  if (limit === Infinity) return { ok: true, claimId: null };
  if (!db) return { ok: false, reason: "unavailable" };

  try {
    const { data, error } = await db.rpc("claim_ai_usage", {
      p_user_id: userId,
      p_feature: feature,
      p_counted: COUNTED_FEATURES[feature],
      p_limit: limit,
      p_since: startOfMonthUtc(now).toISOString(),
    });
    if (error) {
      if (MISSING_FUNCTION_CODES.has(String(error.code ?? ""))) {
        // Deployed before the migration: fall back to the plain count, still failing closed.
        const used = await countMonthlyUsage(db, userId, feature, now);
        if (used === null) return { ok: false, reason: "unavailable" };
        return isOverLimit(used, limit) ? { ok: false, reason: "limit", limit } : { ok: true, claimId: null };
      }
      console.error("[ai-limits] claim_ai_usage failed:", error.message);
      return { ok: false, reason: "unavailable" };
    }
    if (data === null || data === undefined) return { ok: false, reason: "limit", limit };
    return { ok: true, claimId: Number(data) };
  } catch (err) {
    console.error("[ai-limits] claim_ai_usage failed:", err);
    return { ok: false, reason: "unavailable" };
  }
}

/**
 * Give back a reservation whose AI call did not complete. Only an unfilled
 * reservation (model 'pending') is removed, so this is safe to call in a finally
 * block after a successful call too. Best effort.
 */
export async function releaseAiClaim(
  db: Pick<SupabaseClient, "from"> | null,
  claimId: number | null | undefined
): Promise<void> {
  if (claimId === null || claimId === undefined || !db) return;
  try {
    const { error } = await db.from("ai_usage_events").delete().eq("id", claimId).eq("model", "pending");
    if (error) console.error("[ai-limits] Failed to release AI usage claim:", error.message);
  } catch (err) {
    console.error("[ai-limits] Failed to release AI usage claim:", err);
  }
}

export async function checkMonthlyLimit(
  db: Pick<SupabaseClient, "from"> | null,
  userId: string,
  plan: Plan,
  feature: LimitedFeature,
  now: Date = new Date()
): Promise<LimitCheck> {
  const limit = monthlyLimit(plan, feature);
  // Unlimited plans skip the count entirely.
  if (limit === Infinity || !db) return { limited: false, used: 0, limit };
  const used = await countMonthlyUsage(db, userId, feature, now);
  if (used === null) return { limited: false, used: 0, limit };
  return { limited: isOverLimit(used, limit), used, limit };
}
