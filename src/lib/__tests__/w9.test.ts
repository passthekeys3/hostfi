import { describe, expect, it } from 'vitest';
import {
  detectW9FileType,
  generateW9Token,
  hashW9Token,
  isPlausibleW9Token,
  isW9LinkUsable,
  isValidVendorEmail,
  mergeReceivedW9,
  ownsW9StoragePath,
  sanitizeW9FileName,
  summarizeW9ByVendor,
  validateW9Upload,
  w9ExpiryFrom,
  w9HostDisplayName,
  w9Link,
  w9ReceivedEmail,
  w9RequestEmail,
  w9RequestState,
  w9StoragePath,
  W9_MAX_BYTES,
  type W9RequestRow,
} from '../w9';
import { necThreshold, rollupVendors, vendorsMissingW9 } from '../nec-1099';
import { necRollupCsv } from '../nec-1099';

const bytes = (...b: number[]) => new Uint8Array(b);
const ascii = (s: string) => Array.from(s).map(c => c.charCodeAt(0));
const NOW = new Date('2026-12-20T12:00:00Z');

describe('W-9 tokens', () => {
  it('generates 32 random bytes and hashes with SHA-256', () => {
    const { token, hash } = generateW9Token();
    expect(Buffer.from(token, 'base64url')).toHaveLength(32);
    expect(token).toHaveLength(43);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).toBe(hashW9Token(token));
    expect(hash).not.toContain(token);
    expect(generateW9Token().token).not.toBe(token);
  });

  it('hashes deterministically with a known SHA-256 vector', () => {
    expect(hashW9Token('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  it('rejects malformed tokens before any lookup', () => {
    expect(isPlausibleW9Token(generateW9Token().token)).toBe(true);
    expect(isPlausibleW9Token('short')).toBe(false);
    expect(isPlausibleW9Token('a'.repeat(43) + '!')).toBe(false);
    expect(isPlausibleW9Token("a'; drop table--".padEnd(43, 'a'))).toBe(false);
  });

  it('builds the link from the app URL', () => {
    expect(w9Link('tok', 'https://hostfi.ai/')).toBe('https://hostfi.ai/w9/tok');
  });
});

describe('request state and expiry', () => {
  const future = new Date(NOW.getTime() + 86_400_000).toISOString();
  const past = new Date(NOW.getTime() - 1000).toISOString();

  it('expires 30 days out', () => {
    expect(w9ExpiryFrom(NOW).toISOString()).toBe('2027-01-19T12:00:00.000Z');
  });

  it('is open only while requested and unexpired', () => {
    expect(w9RequestState({ status: 'requested', expires_at: future }, NOW)).toBe('open');
    expect(w9RequestState({ status: 'requested', expires_at: past }, NOW)).toBe('expired');
    expect(w9RequestState({ status: 'requested', expires_at: NOW.toISOString() }, NOW)).toBe('expired');
    expect(w9RequestState({ status: 'received', expires_at: future }, NOW)).toBe('received');
    expect(w9RequestState({ status: 'cancelled', expires_at: future }, NOW)).toBe('cancelled');
    expect(w9RequestState({ status: 'weird', expires_at: future }, NOW)).toBe('cancelled');
    expect(w9RequestState({ status: 'requested', expires_at: 'not a date' }, NOW)).toBe('expired');
  });

  it('only open links are usable', () => {
    expect(isW9LinkUsable({ status: 'requested', expires_at: future }, NOW)).toBe(true);
    expect(isW9LinkUsable({ status: 'received', expires_at: future }, NOW)).toBe(false);
    expect(isW9LinkUsable({ status: 'cancelled', expires_at: future }, NOW)).toBe(false);
    expect(isW9LinkUsable({ status: 'requested', expires_at: past }, NOW)).toBe(false);
    expect(isW9LinkUsable(null, NOW)).toBe(false);
  });
});

describe('upload validation by magic bytes', () => {
  it('accepts PDF, JPEG, PNG and HEIC', () => {
    expect(detectW9FileType(bytes(...ascii('%PDF-1.7')))).toEqual({ ext: 'pdf', mime: 'application/pdf' });
    expect(detectW9FileType(bytes(0xff, 0xd8, 0xff, 0xe0, 0, 0))?.ext).toBe('jpg');
    expect(detectW9FileType(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0))?.ext).toBe('png');
    expect(detectW9FileType(bytes(0, 0, 0, 0x18, ...ascii('ftyp'), ...ascii('heic'), 0, 0))).toEqual({ ext: 'heic', mime: 'image/heic' });
    expect(detectW9FileType(bytes(0, 0, 0, 0x18, ...ascii('ftyp'), ...ascii('mif1'), 0, 0))?.ext).toBe('heic');
  });

  it('rejects other types even if the name says otherwise', () => {
    expect(detectW9FileType(bytes(...ascii('MZ\x90\x00')))).toBeNull(); // Windows executable
    expect(detectW9FileType(bytes(...ascii('<html>')))).toBeNull();
    expect(detectW9FileType(bytes(...ascii('GIF89a')))).toBeNull();
    expect(detectW9FileType(bytes(0, 0, 0, 0x18, ...ascii('ftyp'), ...ascii('mp42'), 0, 0))).toBeNull(); // MP4
    expect(detectW9FileType(bytes(0x25, 0x50)) ).toBeNull();
    expect(detectW9FileType(new Uint8Array())).toBeNull();
  });

  it('validates size and emptiness', () => {
    expect(validateW9Upload(new Uint8Array())).toEqual({ ok: false, error: 'The file is empty.' });
    const big = new Uint8Array(W9_MAX_BYTES + 1);
    big.set(ascii('%PDF'));
    expect(validateW9Upload(big)).toMatchObject({ ok: false, error: expect.stringContaining('4 MB') });
    const exact = new Uint8Array(W9_MAX_BYTES);
    exact.set(ascii('%PDF'));
    expect(validateW9Upload(exact).ok).toBe(true);
    expect(validateW9Upload(bytes(...ascii('hello')))).toMatchObject({ ok: false });
  });

  it('sanitizes file names and builds the storage path', () => {
    expect(sanitizeW9FileName('../../etc/passwd')).toBe('passwd');
    expect(sanitizeW9FileName('C:\\docs\\w9 <final>.pdf')).toBe('w9 final.pdf');
    expect(sanitizeW9FileName('')).toBe('w9');
    expect(sanitizeW9FileName('a'.repeat(500)).length).toBe(120);
    expect(w9StoragePath('u1', 'r1', 'pdf', NOW)).toBe(`u1/r1/${NOW.getTime()}.pdf`);
  });
});

describe('download ownership', () => {
  it('serves a path only to the user and request it was written for', () => {
    expect(ownsW9StoragePath('u1', 'r1', 'u1/r1/123.pdf')).toBe(true);
    expect(ownsW9StoragePath('u2', 'r1', 'u1/r1/123.pdf')).toBe(false);
    expect(ownsW9StoragePath('u1', 'r2', 'u1/r1/123.pdf')).toBe(false);
    expect(ownsW9StoragePath('u1', 'r1', 'u1/r1/../../u2/r9/1.pdf')).toBe(false);
    expect(ownsW9StoragePath('u1', 'r1', null)).toBe(false);
    expect(ownsW9StoragePath('u1', 'r1', 'u1/r10/1.pdf')).toBe(false);
  });
});

const row = (over: Partial<W9RequestRow>): W9RequestRow => ({
  id: 'r', vendor_key: 'ada cleaner', vendor_name: 'Ada Cleaner', status: 'requested',
  requested_at: '2026-12-01T00:00:00Z', received_at: null, expires_at: '2027-01-01T00:00:00Z', ...over,
});

describe('vendor W-9 status', () => {
  it('summarizes none / requested / on file', () => {
    const map = summarizeW9ByVendor([
      row({ id: 'a', vendor_key: 'ada cleaner', status: 'received', received_at: '2026-12-05T00:00:00Z' }),
      row({ id: 'b', vendor_key: 'handy pat', requested_at: '2026-12-10T00:00:00Z' }),
      row({ id: 'c', vendor_key: 'old co', status: 'cancelled' }),
      row({ id: 'd', vendor_key: 'late co', expires_at: '2026-12-02T00:00:00Z' }),
    ], NOW);
    expect(map.get('ada cleaner')).toEqual({ kind: 'received', requestId: 'a', date: '2026-12-05T00:00:00Z' });
    expect(map.get('handy pat')).toMatchObject({ kind: 'requested', requestId: 'b', expired: false });
    expect(map.get('late co')).toMatchObject({ kind: 'requested', expired: true });
    expect(map.has('old co')).toBe(false);
  });

  it('prefers a received upload over a newer open request', () => {
    const map = summarizeW9ByVendor([
      row({ id: 'a', status: 'received', received_at: '2026-12-05T00:00:00Z', requested_at: '2026-12-01T00:00:00Z' }),
      row({ id: 'b', requested_at: '2026-12-15T00:00:00Z' }),
    ], NOW);
    expect(map.get('ada cleaner')).toMatchObject({ kind: 'received', requestId: 'a' });
  });

  it('merges received uploads into the hand-kept profiles', () => {
    const merged = mergeReceivedW9(
      [{ vendorKey: 'ada cleaner', w9OnFile: false, tinLast4: '1234' }, { vendorKey: 'other', w9OnFile: true, tinLast4: null }],
      [{ vendor_key: 'ada cleaner', status: 'received' }, { vendor_key: 'new co', status: 'received' }, { vendor_key: 'x', status: 'requested' }]
    );
    expect(merged.find(p => p.vendorKey === 'ada cleaner')).toEqual({ vendorKey: 'ada cleaner', w9OnFile: true, tinLast4: '1234' });
    expect(merged.find(p => p.vendorKey === 'new co')).toEqual({ vendorKey: 'new co', w9OnFile: true, tinLast4: null });
    expect(merged.find(p => p.vendorKey === 'other')?.w9OnFile).toBe(true);
    expect(merged.some(p => p.vendorKey === 'x')).toBe(false);
  });
});

describe('threshold badge logic', () => {
  const payments = [
    { vendor: 'Ada Cleaner', amount: 2000, date: '2026-02-01', status: 'paid', category: 'cleaning' },
    { vendor: 'Handy Pat', amount: 1999.99, date: '2026-03-01', status: 'paid', category: 'maintenance' },
    { vendor: 'Pool Guy', amount: 5000, date: '2026-04-01', status: 'paid', category: 'maintenance' },
  ];

  it('flags vendors at or over the 2026 threshold with no W-9', () => {
    const rollup = rollupVendors(payments, [], 2026);
    expect(necThreshold(2026).amount).toBe(2000);
    expect(vendorsMissingW9(rollup).map(r => r.vendorName).sort()).toEqual(['Ada Cleaner', 'Pool Guy']);
  });

  it('stops flagging a vendor once a W-9 is on file, by hand or by upload', () => {
    const profiles = mergeReceivedW9(
      [{ vendorKey: 'ada cleaner', w9OnFile: true, tinLast4: null }],
      [{ vendor_key: 'pool guy', status: 'received' }]
    );
    expect(vendorsMissingW9(rollupVendors(payments, profiles, 2026))).toEqual([]);
  });

  it('uses the $600 threshold for 2025 and flags no one when the year has no fixed amount', () => {
    const old = rollupVendors(payments.map(p => ({ ...p, date: p.date.replace('2026', '2025') })), [], 2025);
    expect(vendorsMissingW9(old)).toHaveLength(3);
    const later = rollupVendors(payments.map(p => ({ ...p, date: p.date.replace('2026', '2027') })), [], 2027);
    expect(vendorsMissingW9(later)).toEqual([]);
  });
});

describe('CPA 1099-NEC W-9 column', () => {
  it('writes yes for an uploaded W-9 and no otherwise', () => {
    const profiles = mergeReceivedW9([], [{ vendor_key: 'ada cleaner', status: 'received' }]);
    const rollup = rollupVendors([
      { vendor: 'Ada Cleaner', amount: 2500, date: '2026-02-01', status: 'paid', category: 'cleaning' },
      { vendor: 'Pool Guy', amount: 2500, date: '2026-02-01', status: 'paid', category: 'maintenance' },
    ], profiles, 2026);
    const lines = necRollupCsv(rollup).split('\n');
    expect(lines[1]).toContain('"W-9 on file"');
    expect(lines.find(l => l.includes('Ada Cleaner'))).toContain('"yes"');
    expect(lines.find(l => l.includes('Pool Guy'))).toContain('"no"');
  });
});

describe('names and emails', () => {
  it('names the host or property, never an email', () => {
    expect(w9HostDisplayName(' Sam Host ', 'Beach House')).toBe('Sam Host');
    expect(w9HostDisplayName(null, 'Beach House')).toBe('Beach House');
    expect(w9HostDisplayName('', null)).toBe('A HostFi user');
  });

  it('validates vendor emails', () => {
    expect(isValidVendorEmail('a@b.co')).toBe(true);
    expect(isValidVendorEmail('no-at-sign')).toBe(false);
    expect(isValidVendorEmail('a b@c.com')).toBe(false);
    expect(isValidVendorEmail('<x>@c.com')).toBe(false);
  });

  it('escapes every user-controlled value in the emails', () => {
    const evil = '<img src=x onerror=alert(1)>"&';
    const req = w9RequestEmail({ hostName: evil, vendorName: evil, link: 'https://hostfi.ai/w9/t"><script>', expiresAt: NOW });
    expect(req.html).not.toContain('<img');
    expect(req.html).not.toContain('<script>');
    expect(req.html).toContain('&lt;img');
    expect(req.html).toContain('2026-12-20');
    expect(req.html).toContain('W-9');
    const got = w9ReceivedEmail({ vendorName: evil, dashboardUrl: 'https://hostfi.ai/dashboard/nec' });
    expect(got.html).not.toContain('<img');
    expect(got.subject).not.toMatch(/[\r\n]/);
  });
});

describe('W-9 upload size limit', () => {
  it('keeps the largest accepted upload under the 4.5 MB function body limit', () => {
    // The route allows 64 KB of multipart overhead on top of the file.
    expect(W9_MAX_BYTES + 64 * 1024).toBeLessThan(4_500_000);
  });
});
