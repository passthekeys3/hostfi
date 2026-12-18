import { describe, expect, it } from 'vitest';
import { assessApp } from '../known-apps';

describe('assessApp', () => {
  it('recognises the usual assistants by where approval returns to', () => {
    expect(assessApp('Claude', 'https://claude.ai/api/mcp/auth_callback')).toMatchObject({ trust: 'known', brand: 'Claude' });
    expect(assessApp('ChatGPT', 'https://chatgpt.com/connector_platform_oauth_redirect')).toMatchObject({ trust: 'known', brand: 'ChatGPT' });
    expect(assessApp('Gemini', 'https://gemini.google.com/oauth/callback')).toMatchObject({ trust: 'known', brand: 'Gemini' });
    expect(assessApp('Grok', 'https://grok.com/oauth/callback')).toMatchObject({ trust: 'known', brand: 'Grok' });
  });

  it('trusts the address, not the name', () => {
    expect(assessApp('My cool notes app', 'https://claude.ai/cb').trust).toBe('known');
  });

  it('warns when a name imitates an assistant but the address is someone else', () => {
    expect(assessApp('Claude', 'https://claude-ai.example.com/cb')).toMatchObject({ trust: 'lookalike', brand: 'Claude', host: 'claude-ai.example.com' });
    expect(assessApp('Official ChatGPT', 'https://evil.test/cb').trust).toBe('lookalike');
  });

  it('does not accept look-alike or sub-domain hosts as known', () => {
    expect(assessApp('x', 'https://claude.ai.evil.test/cb').trust).not.toBe('known');
    expect(assessApp('x', 'https://evil.test/claude.ai').trust).not.toBe('known');
    expect(assessApp('x', 'https://user.claude.ai/cb').trust).not.toBe('known');
  });

  it('flags other apps as unknown, including unsecured web addresses', () => {
    expect(assessApp('Notes helper', 'https://notes.example.org/cb')).toMatchObject({ trust: 'unknown', host: 'notes.example.org' });
    expect(assessApp('Claude', 'http://claude.ai/cb').trust).toBe('lookalike');
    expect(assessApp('Other', 'http://claude.ai/cb').trust).toBe('unknown');
  });

  it('treats apps on the person\'s own computer as local', () => {
    expect(assessApp('Claude Code', 'http://localhost:54321/callback').trust).toBe('local');
    expect(assessApp('x', 'http://127.0.0.1:8080/cb').trust).toBe('local');
    expect(assessApp('Cursor', 'cursor://anysphere.cursor-mcp/oauth/callback')).toMatchObject({ trust: 'local', host: 'cursor' });
  });

  it('does not treat a localhost-looking public host as local', () => {
    expect(assessApp('x', 'http://localhost.evil.test/cb').trust).toBe('unknown');
  });

  it('handles an address that cannot be parsed', () => {
    expect(assessApp('x', 'not a url').trust).toBe('unknown');
  });
});
