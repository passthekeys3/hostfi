import { getServiceClient } from "@/lib/supabase/service";
import { HAIKU_MODEL, SONNET_MODEL } from "@/lib/ai-models";

/** What an AI call was for. Stored in ai_usage_events.feature. */
export type AiFeature =
  | "ask"
  | "categorize"
  | "receipt_scan"
  | "email_parse"
  | "bill_parse";

/** US dollars per million tokens. */
export interface ModelPrice {
  input: number;
  output: number;
}

/**
 * Price per million tokens, keyed by model id. Ids the code uses come from
 * ai-models.ts; the rest are kept so older ids still price correctly.
 */
export const MODEL_PRICES: Record<string, ModelPrice> = {
  [HAIKU_MODEL]: { input: 0.1, output: 0.5 },
  [SONNET_MODEL]: { input: 2, output: 10 },
  "claude-opus-5-5": { input: 4, output: 20 },
  "claude-haiku-4-5": { input: 1, output: 5 },
  "claude-sonnet-4-6": { input: 3, output: 15 },
};

export interface TokenUsage {
  input_tokens?: number | null;
  output_tokens?: number | null;
}

/**
 * Cost in USD for one call, rounded to the column's 6 decimals.
 * An unknown model costs 0 and logs a warning, so a new model id never breaks
 * logging; add its price to MODEL_PRICES.
 */
export function calculateCostUsd(model: string, usage: TokenUsage): number {
  const price = MODEL_PRICES[model];
  if (!price) {
    console.warn(`[ai-usage] No price for model "${model}"; recording cost 0`);
    return 0;
  }
  const input = Math.max(0, usage.input_tokens ?? 0);
  const output = Math.max(0, usage.output_tokens ?? 0);
  const cost = (input * price.input + output * price.output) / 1_000_000;
  return Math.round(cost * 1e6) / 1e6;
}

export interface AiUsageContext {
  /** Who the call was for. null when the caller has no user (it is still logged). */
  userId: string | null;
  feature: AiFeature;
  /**
   * Usage row reserved for this call by claimMonthlyUse (ai-limits.ts). The first
   * call recorded with it fills that row in; any later call inserts its own row.
   */
  claimId?: number | null;
}

/**
 * Record one Anthropic call from the response's `usage` block. Best effort:
 * any failure is logged and swallowed, so logging can never fail the request.
 * Call it after every Anthropic API call, with the service client.
 */
export async function recordAiUsage(
  ctx: AiUsageContext,
  model: string,
  usage: TokenUsage | null | undefined
): Promise<void> {
  try {
    const db = getServiceClient();
    if (!db) return;
    const details = {
      feature: ctx.feature,
      model,
      input_tokens: Math.max(0, usage?.input_tokens ?? 0),
      output_tokens: Math.max(0, usage?.output_tokens ?? 0),
      cost_usd: calculateCostUsd(model, usage ?? {}),
    };

    if (ctx.claimId !== null && ctx.claimId !== undefined) {
      // Fill in the reserved row, if it is still unfilled.
      const { data: filled, error: fillError } = await db
        .from("ai_usage_events")
        .update(details)
        .eq("id", ctx.claimId)
        .eq("model", "pending")
        .select("id");
      if (!fillError && Array.isArray(filled) && filled.length > 0) return;
      if (fillError) console.error("[ai-usage] Failed to fill reserved usage row:", fillError.message);
    }

    const { error } = await db.from("ai_usage_events").insert({ user_id: ctx.userId, ...details });
    if (error) {
      console.error("[ai-usage] Failed to record usage:", error.message);
    }
  } catch (err) {
    console.error("[ai-usage] Failed to record usage:", err);
  }
}
