import { describe, it, expect, vi, beforeEach } from 'vitest';
import { verifyPostmarkRequest } from '../postmark-auth';

const GOOD_IP = '50.31.156.6';
const basic = (user: string, pass: string) =>
  `Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}`;
const prod = { secret: 's3cret', nodeEnv: 'production' };

describe('verifyPostmarkRequest', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  it('bypasses in non-production', () => {
    expect(verifyPostmarkRequest({ authorization: null, ip: '1.1.1.1' }, { secret: 'x', nodeEnv: 'development' })).toBe(true);
  });
  it('accepts valid Basic auth', () => {
    expect(verifyPostmarkRequest({ authorization: basic('postmark', 's3cret'), ip: '1.1.1.1' }, prod)).toBe(true);
  });
  it('rejects wrong password', () => {
    expect(verifyPostmarkRequest({ authorization: basic('postmark', 'nope'), ip: GOOD_IP }, prod)).toBe(false);
  });
  it('accepts legacy Bearer', () => {
    expect(verifyPostmarkRequest({ authorization: 'Bearer s3cret', ip: '1.1.1.1' }, prod)).toBe(true);
  });
  it('accepts allowlisted IP without auth when secret is set (transition)', () => {
    expect(verifyPostmarkRequest({ authorization: null, ip: GOOD_IP }, prod)).toBe(true);
  });
  it('rejects unknown IP without auth when secret is set', () => {
    expect(verifyPostmarkRequest({ authorization: null, ip: '1.1.1.1' }, prod)).toBe(false);
  });
  it('rejects wrong credentials even from an allowlisted IP', () => {
    const bad = 'Basic ' + Buffer.from('postmark:nope').toString('base64');
    expect(verifyPostmarkRequest({ authorization: bad, ip: GOOD_IP }, prod)).toBe(false);
  });
  it('allows allowlisted IP when no secret', () => {
    expect(verifyPostmarkRequest({ authorization: null, ip: GOOD_IP }, { nodeEnv: 'production' })).toBe(true);
  });
  it('rejects other IP when no secret', () => {
    expect(verifyPostmarkRequest({ authorization: null, ip: '9.9.9.9' }, { nodeEnv: 'production' })).toBe(false);
  });
});
