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

/** Image types Claude can read. */
export const READABLE_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];

/** The message block for an uploaded file: PDFs go as documents, photos as images. */
export function fileBlock(base64: string, contentType: string) {
  let mediaType = contentType.split(";")[0].trim().toLowerCase();
  if (mediaType === "image/jpg") mediaType = "image/jpeg";
  if (mediaType !== "application/pdf" && !READABLE_IMAGE_TYPES.includes(mediaType)) {
    throw new Error("This file type can't be read. Use a JPG, PNG, WebP or PDF.");
  }
  return {
    type: mediaType === "application/pdf" ? "document" : "image",
    source: { type: "base64", media_type: mediaType, data: base64 },
  };
}

const TIMEOUT_MS = 60_000;

/** POST to Claude, trying once more if the service is busy or the connection drops. */
async function postMessage(apiKey: string, body: string): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const lastTry = attempt > 0;
    try {
      const response = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": apiKey,
          "anthropic-version": "2023-06-01",
        },
        body,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (lastTry || (response.status !== 429 && response.status < 500)) return response;
    } catch (error) {
      // A second minute-long wait would outlast the caller, so a timeout isn't retried.
      if (lastTry || (error instanceof Error && error.name === "TimeoutError")) throw error;
    }
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
}

/**
 * Send one user message to Claude and return the first JSON object
 * found in the text reply. Shared by the bill and receipt parsers.
 */
export async function callClaudeForJson(opts: {
  apiKey: string;
  /** Haiku unless set. */
  model?: string;
  system: string;
  maxTokens: number;
  content: string | unknown[];
  /** Who the call is for and why, for the AI usage log. */
  usage: AiUsageContext;
}): Promise<ModelJson> {
  const model = opts.model ?? HAIKU_MODEL;
  const response = await postMessage(opts.apiKey, JSON.stringify({
    model,
    max_tokens: opts.maxTokens,
    ...replyControls(model),
    system: opts.system,
    messages: [{ role: "user", content: opts.content }],
  }));

  if (!response.ok) {
    const err = await response.text();
    console.error(`Claude request failed (${response.status}):`, err.slice(0, 500));
    throw new Error("The document reader is unavailable right now. Please try again.");
  }

  const data = await response.json();
  await recordAiUsage(opts.usage, model, data?.usage);
  if (data?.stop_reason === "refusal") throw new Error("The document reader declined this file.");
  if (data?.stop_reason === "max_tokens") throw new Error("This document is too long to read in one go.");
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
