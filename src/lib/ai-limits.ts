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
