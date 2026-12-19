import { describe, expect, it } from 'vitest';
import { ASSISTANT_GUIDES, MCP_URL, OWN_AI_GUIDE_PATH } from '../ai-assistant-guide';
import { askLimitMessage } from '../ai-limit-messages';

describe('own AI guide', () => {
  it('points at the live connector and has one tab per assistant', () => {
    expect(MCP_URL).toBe('https://hostfi.ai/api/mcp');
    const ids = ASSISTANT_GUIDES.map(g => g.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(expect.arrayContaining(['claude', 'chatgpt', 'gemini', 'grok', 'other']));
    for (const guide of ASSISTANT_GUIDES) {
      expect(guide.steps.length).toBeGreaterThan(0);
      expect(guide.steps.some(step => /paste the connector address/i.test(step))).toBe(true);
      if (guide.helpUrl) expect(guide.helpUrl).toMatch(/^https:\/\//);
    }
    expect(OWN_AI_GUIDE_PATH).toBe('/dashboard/connect-ai');
  });

  it('suggests connecting your own AI when Pro runs out of Ask AI questions', () => {
    expect(askLimitMessage('pro', 300)).toMatch(/your own AI assistant/);
    expect(askLimitMessage('pro', 300)).toMatch(/doesn't count toward this limit/);
  });
});
