import { anthropicText, HAIKU_MODEL, replyControls } from "@/lib/ai-models";

/**
 * Send one user message to Claude (Haiku) and return the first JSON object
 * found in the text reply. Shared by the bill and receipt parsers.
 */
export async function callClaudeForJson(opts: {
  apiKey: string;
  system: string;
  maxTokens: number;
  content: string | unknown[];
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
  const text = anthropicText(data);

  const jsonMatch = text.match(/\{[\s\S]*\}/);
  if (!jsonMatch) {
    throw new Error("Failed to extract JSON from AI response");
  }

  return JSON.parse(jsonMatch[0]);
}
