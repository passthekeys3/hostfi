import { describe, it, expect } from 'vitest';
import { askAnswerFromMessage, ASK_EMPTY_ANSWER, ASK_REFUSAL_ANSWER, ASK_TRUNCATED_NOTE } from '../ask-answer';

describe('askAnswerFromMessage', () => {
  it('returns the text of a normal reply', () => {
    expect(askAnswerFromMessage({ stop_reason: 'end_turn', content: [{ type: 'thinking' }, { type: 'text', text: 'You spent $1,200.00.' }] }))
      .toEqual({ answer: 'You spent $1,200.00.', refused: false });
  });
  it('joins several text blocks', () => {
    const { answer } = askAnswerFromMessage({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'One.' }, { type: 'text', text: 'Two.' }] });
    expect(answer).toBe('One.\n\nTwo.');
  });
  it('shows a friendly message for a refusal, even with partial text', () => {
    expect(askAnswerFromMessage({ stop_reason: 'refusal', content: [{ type: 'text', text: 'Partial' }] }))
      .toEqual({ answer: ASK_REFUSAL_ANSWER, refused: true });
    expect(askAnswerFromMessage({ stop_reason: 'refusal', content: [] }).answer).toBe(ASK_REFUSAL_ANSWER);
  });
  it('notes when the answer was cut off at max_tokens', () => {
    expect(askAnswerFromMessage({ stop_reason: 'max_tokens', content: [{ type: 'text', text: 'Revenue was' }] }).answer)
      .toBe(`Revenue was\n\n${ASK_TRUNCATED_NOTE}`);
  });
  it('falls back when there is no text', () => {
    expect(askAnswerFromMessage({ stop_reason: 'end_turn', content: [{ type: 'thinking' }] }).answer).toBe(ASK_EMPTY_ANSWER);
  });
});
