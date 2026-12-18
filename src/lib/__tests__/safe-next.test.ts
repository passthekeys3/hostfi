import { describe, expect, it } from 'vitest';
import { loginUrlFor, safeNextPath } from '../safe-next';

describe('safeNextPath', () => {
  it('allows paths on this site, with a query', () => {
    expect(safeNextPath('/dashboard')).toBe('/dashboard');
    expect(safeNextPath('/oauth/consent?authorization_id=abc-123')).toBe('/oauth/consent?authorization_id=abc-123');
  });

  it('falls back for anything that could leave the site', () => {
    for (const bad of ['https://evil.example/x', '//evil.example', '/\\evil.example', '\\\\evil.example', 'javascript:alert(1)', 'dashboard', '/a\nb', '/a\u0000b', '']) {
      expect(safeNextPath(bad)).toBe('/dashboard');
    }
    expect(safeNextPath(null)).toBe('/dashboard');
    expect(safeNextPath(undefined)).toBe('/dashboard');
    expect(safeNextPath('/' + 'a'.repeat(3000))).toBe('/dashboard');
  });

  it('uses the given fallback', () => {
    expect(safeNextPath('//x', '/login')).toBe('/login');
  });
});

describe('loginUrlFor', () => {
  it('sends people to sign in and back, keeping the request id', () => {
    const url = loginUrlFor('/oauth/consent?authorization_id=a b&x=1');
    expect(url.startsWith('/login?next=')).toBe(true);
    const next = decodeURIComponent(url.slice('/login?next='.length));
    expect(next).toBe('/oauth/consent?authorization_id=a b&x=1');
  });

  it('never builds a login link to another site', () => {
    expect(loginUrlFor('https://evil.example')).toBe('/login?next=%2Fdashboard');
  });
});
