import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { unsubscribeToken, verifyUnsubscribeToken, unsubscribePageUrl, unsubscribeApiUrl } from '../unsubscribe-token';

const saved = { u: process.env.UNSUBSCRIBE_SECRET, c: process.env.CREDENTIALS_ENCRYPTION_KEY };

describe('unsubscribe-token', () => {
  beforeEach(() => {
    process.env.UNSUBSCRIBE_SECRET = 'test-unsub-secret';
  });
  afterEach(() => {
    if (saved.u === undefined) delete process.env.UNSUBSCRIBE_SECRET; else process.env.UNSUBSCRIBE_SECRET = saved.u;
    if (saved.c === undefined) delete process.env.CREDENTIALS_ENCRYPTION_KEY; else process.env.CREDENTIALS_ENCRYPTION_KEY = saved.c;
  });

  it('round-trips', () => {
    const t = unsubscribeToken('user-1');
    expect(verifyUnsubscribeToken('user-1', t)).toBe(true);
  });
  it('rejects a tampered token', () => {
    const t = unsubscribeToken('user-1');
    const bad = (t[0] === 'A' ? 'B' : 'A') + t.slice(1);
    expect(verifyUnsubscribeToken('user-1', bad)).toBe(false);
    expect(verifyUnsubscribeToken('user-1', '')).toBe(false);
    expect(verifyUnsubscribeToken('user-1', 'short')).toBe(false);
  });
  it("rejects another user's token", () => {
    expect(verifyUnsubscribeToken('user-2', unsubscribeToken('user-1'))).toBe(false);
  });
  it('falls back to CREDENTIALS_ENCRYPTION_KEY', () => {
    delete process.env.UNSUBSCRIBE_SECRET;
    process.env.CREDENTIALS_ENCRYPTION_KEY = 'enc-key';
    expect(verifyUnsubscribeToken('u', unsubscribeToken('u'))).toBe(true);
  });
  it('verify returns false (and token throws) with no key', () => {
    const t = unsubscribeToken('user-1');
    delete process.env.UNSUBSCRIBE_SECRET;
    delete process.env.CREDENTIALS_ENCRYPTION_KEY;
    expect(verifyUnsubscribeToken('user-1', t)).toBe(false);
    expect(() => unsubscribeToken('user-1')).toThrow();
  });
  it('builds page and api urls', () => {
    expect(unsubscribePageUrl('abc')).toMatch(/\/unsubscribe\?u=abc&t=/);
    expect(unsubscribeApiUrl('abc')).toMatch(/\/api\/email\/unsubscribe\?u=abc&t=/);
  });
});
