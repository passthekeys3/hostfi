/**
 * Claude model ids used by HostFi.
 *
 * Ask AI and the manual bill parser use Sonnet 5.5. Receipt and inbound email
 * parsing use Haiku 5.5, the current model for high-volume extraction.
 * Both think by default, and thinking tokens count toward max_tokens, so a
 * short JSON reply can be cut off before any text. replyControls() sends the
 * lowest thinking setting each model accepts.
 */
export const SONNET_MODEL = "claude-sonnet-5-5";
export const HAIKU_MODEL = "claude-haiku-5-5";

export type ReplyEffort = "low" | "medium";

export interface ReplyControls {
  thinking: { type: "disabled" } | { type: "between_tools" };
  output_config: { effort: ReplyEffort };
}

/**
 * Haiku 5.5 accepts thinking disabled at medium effort or below.
 * Sonnet 5.5 rejects disabled and uses between_tools, which skips the
 * up-front thinking block. A 400 is returned if either is paired with
 * xhigh or max effort.
 */
export function replyControls(model: string, effort: ReplyEffort = "low"): ReplyControls {
  if (model === HAIKU_MODEL) {
    return {
      thinking: { type: "disabled" },
      output_config: { effort },
    };
  }
  return {
    thinking: { type: "between_tools" },
    output_config: { effort },
  };
}

type ContentBlock = { type?: string; text?: string };

/** First text block. Newer models may lead with a thinking block. */
export function anthropicText(data: { content?: ContentBlock[] | null }): string {
  const block = data.content?.find((b) => b.type === "text" && typeof b.text === "string");
  return block?.text ?? "";
}
