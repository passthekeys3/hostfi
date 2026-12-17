import { anthropicText, HAIKU_MODEL, replyControls } from "@/lib/ai-models";
import { recordAiUsage, type AiUsageContext } from "@/lib/ai-usage";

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
}): Promise<any> {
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

  return JSON.parse(jsonMatch[0]);
}
