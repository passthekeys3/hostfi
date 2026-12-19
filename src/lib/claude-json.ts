import { anthropicText, HAIKU_MODEL, replyControls } from "@/lib/ai-models";
import { recordAiUsage, type AiUsageContext } from "@/lib/ai-usage";
import { isCalendarDate } from "./utils";
import { EXPENSE_CATEGORY_CONFIG, type ExpenseCategory } from "./expense-categories";

/** Options the bill and receipt parsers take for usage logging and limits. */
export interface ParseOptions {
  /** User the parse is for. null when there is none (still logged). */
  userId?: string | null;
  /**
   * false skips AI categorization (the Free monthly limit is used up): the
   * model is told not to categorize and the category is left as "other".
   */
  categorize?: boolean;
  /** Usage row reserved by claimMonthlyUse for this parse; recordAiUsage fills it in. */
  claimId?: number | null;
}

/** Added to a parser's system prompt when categorization is skipped. */
export const SKIP_CATEGORY_INSTRUCTION =
  '\n\nDo not categorize. Set "category_suggestion" to "other" and ignore the category rules above.';

/**
 * Send one user message to Claude (Haiku) and return the first JSON object
 * found in the text reply. Shared by the bill and receipt parsers.
 */
export async function callClaudeForJson(opts: {
  apiKey: string;
  system: string;
  maxTokens: number;
  content: string | unknown[];
  /** Who the call is for and why, for the AI usage log. */
  usage: AiUsageContext;
}): Promise<ModelJson> {
  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": opts.apiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: HAIKU_MODEL,
      max_tokens: opts.maxTokens,
      ...replyControls(HAIKU_MODEL),
      system: opts.system,
      messages: [
        {
          role: "user",
          content: opts.content,
        },
      ],
    }),
  });

  if (!response.ok) {
    const err = await response.text();
    throw new Error(`Anthropic API error: ${response.status} - ${err}`);
  }

  const data = await response.json();
  await recordAiUsage(opts.usage, HAIKU_MODEL, data?.usage);
  const text = anthropicText(data);

  const jsonMatch = text.match(/\{[\s\S]*\}/);
  if (!jsonMatch) {
    throw new Error("Failed to extract JSON from AI response");
  }

  const value: unknown = JSON.parse(jsonMatch[0]);
  return value && typeof value === "object" && !Array.isArray(value) ? (value as ModelJson) : {};
}

/** A JSON object returned by the model. Its fields are unchecked until read with the helpers below. */
export type ModelJson = Record<string, unknown>;

/** A non-empty string, trimmed and capped, or null. */
export function jsonString(value: unknown, maxLength = 500): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim().slice(0, maxLength);
  return text || null;
}

/** A finite number (numeric strings such as "42.10" or "$42.10" accepted), or null. */
export function jsonNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string") {
    const n = Number(value.replace(/[$,\s]/g, ""));
    return value.trim() && Number.isFinite(n) ? n : null;
  }
  return null;
}

/** A real YYYY-MM-DD date, or null (the model may answer "N/A" or "2026-02-30"). */
export function jsonDate(value: unknown): string | null {
  return isCalendarDate(value) ? value.slice(0, 10) : null;
}

/** A known expense category, else "other". */
export function jsonCategory(value: unknown): ExpenseCategory {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(EXPENSE_CATEGORY_CONFIG, value)
    ? (value as ExpenseCategory)
    : "other";
}
