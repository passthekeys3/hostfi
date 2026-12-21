import { describe, it, expect, vi } from 'vitest';

let answer: { address: string; family: number }[] = [];
vi.mock('node:dns', () => {
  const lookup = (_h: string, _o: unknown, cb: (e: null, a: typeof answer) => void) => cb(null, answer);
  return { lookup, default: { lookup } };
});

import { isPublicAddress, postWebhook, publicLookup, webhookUrlProblem } from '../integrations/webhook-delivery';

describe('webhook addresses', () => {
  it.each(['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0',
    '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1', '2002:a00:1::', 'nonsense'])('%s is not public', a => expect(isPublicAddress(a)).toBe(false));
  it.each(['8.8.8.8', '172.32.0.1', '2606:4700::1111'])('%s is public', a => expect(isPublicAddress(a)).toBe(true));

  it.each(['http://example.com', 'https://127.0.0.1/x', 'https://[::1]/x', 'https://2130706433/', 'https://a:b@example.com',
    'https://example.com:6379', 'file:///etc/passwd', 'nope'])('refuses %s', u => expect(webhookUrlProblem(u)).toBeTruthy());
  it('accepts a normal webhook address', () => expect(webhookUrlProblem('https://hooks.zapier.com/hooks/catch/1/a')).toBeNull());

  it('refuses a domain that points at a private address, even among public ones', async () => {
    answer = [{ address: '8.8.8.8', family: 4 }, { address: '169.254.169.254', family: 4 }];
    await expect(postWebhook('https://evil.example.com/x', {}, '{}')).rejects.toThrow('not a public address');
  });

  it('connects to the address it checked', () => {
    answer = [{ address: '8.8.8.8', family: 4 }];
    const cb = vi.fn();
    publicLookup('ok.example.com', { all: true }, cb);
    publicLookup('ok.example.com', {}, cb);
    expect(cb.mock.calls).toEqual([[null, answer], [null, '8.8.8.8', 4]]);
  });
});
