/**
 * "How did you hear about HostFi?" on the sign-up form. The AI choices also
 * ask what the person typed, so we learn which questions make AI assistants
 * recommend HostFi (the Tally playbook, Dec 2026). Saved in the auth user's
 * metadata (heard_from, ai_prompt); no table change. Safe in client components.
 */
export const HEARD_OPTIONS = [
  { value: "chatgpt", label: "ChatGPT", ai: true },
  { value: "claude", label: "Claude", ai: true },
  { value: "gemini", label: "Gemini", ai: true },
  { value: "perplexity", label: "Perplexity", ai: true },
  { value: "other-ai", label: "Another AI assistant", ai: true },
  { value: "search", label: "Google or Bing search", ai: false },
  { value: "youtube", label: "YouTube", ai: false },
  { value: "community", label: "A Facebook group or Reddit", ai: false },
  { value: "host", label: "Another host or a friend", ai: false },
  { value: "accountant", label: "My accountant or CPA", ai: false },
  { value: "other", label: "Somewhere else", ai: false },
] as const;

export type HeardFrom = (typeof HEARD_OPTIONS)[number]["value"];

export const isAiSource = (value: unknown): boolean => HEARD_OPTIONS.some((o) => o.value === value && o.ai);

/** Metadata to save: a known choice, plus the cleaned AI prompt (max 500 characters) for AI choices only. */
export function heardMetadata(heardFrom: unknown, aiPrompt: unknown): { heard_from?: HeardFrom; ai_prompt?: string } {
  const choice = HEARD_OPTIONS.find((o) => o.value === heardFrom);
  if (!choice) return {};
  if (!choice.ai || typeof aiPrompt !== "string") return { heard_from: choice.value };
  const prompt = aiPrompt.replace(/[\x00-\x1f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, 500);
  return prompt ? { heard_from: choice.value, ai_prompt: prompt } : { heard_from: choice.value };
}
