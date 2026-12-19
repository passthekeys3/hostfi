/**
 * Turns an Ask AI model reply into the answer shown to the user. Checks the
 * stop reason before reading the content: a safety decline (`refusal`) is an
 * HTTP 200 whose content may be empty or partial, and a reply cut off at
 * `max_tokens` should say so instead of ending mid-sentence.
 */
export const ASK_REFUSAL_ANSWER =
  "I can't help with that question. Try asking about your expenses, revenue, bookings or properties, for example \"Which property earned the most this year?\"";
export const ASK_EMPTY_ANSWER = 'Unable to generate a response. Please try asking again.';
export const ASK_TRUNCATED_NOTE = '(This answer was cut short. Ask a narrower question for the full picture.)';

interface ReplyLike {
  stop_reason?: string | null;
  content: ReadonlyArray<{ type: string; text?: string }>;
}

export function askAnswerFromMessage(message: ReplyLike): { answer: string; refused: boolean } {
  if (message.stop_reason === 'refusal') {
    return { answer: ASK_REFUSAL_ANSWER, refused: true };
  }
  const text = message.content
    .filter(block => block.type === 'text' && typeof block.text === 'string')
    .map(block => block.text as string)
    .join('\n\n')
    .trim();
  if (!text) return { answer: ASK_EMPTY_ANSWER, refused: false };
  if (message.stop_reason === 'max_tokens') {
    return { answer: `${text}\n\n${ASK_TRUNCATED_NOTE}`, refused: false };
  }
  return { answer: text, refused: false };
}
