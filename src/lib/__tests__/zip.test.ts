import { describe, it, expect } from 'vitest';
import { crc32, createZip, dosDateTime } from '../zip';

interface ParsedEntry { name: string; data: Uint8Array; crc: number; flags: number; method: number }

function parseZip(zip: Uint8Array) {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const eocd = zip.length - 22;
  expect(view.getUint32(eocd, true)).toBe(0x06054b50);
  const count = view.getUint16(eocd + 10, true);
  expect(view.getUint16(eocd + 8, true)).toBe(count);
  const centralSize = view.getUint32(eocd + 12, true);
  const centralStart = view.getUint32(eocd + 16, true);
  expect(centralStart + centralSize).toBe(eocd);
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const entries: ParsedEntry[] = [];
  let pos = centralStart;
  for (let i = 0; i < count; i++) {
    expect(view.getUint32(pos, true)).toBe(0x02014b50);
    const flags = view.getUint16(pos + 8, true);
    const method = view.getUint16(pos + 10, true);
    const crc = view.getUint32(pos + 16, true);
    const size = view.getUint32(pos + 24, true);
    const nameLen = view.getUint16(pos + 28, true);
    const offset = view.getUint32(pos + 42, true);
    const name = decoder.decode(zip.subarray(pos + 46, pos + 46 + nameLen));
    expect(view.getUint32(offset, true)).toBe(0x04034b50);
    const localNameLen = view.getUint16(offset + 26, true);
    const localExtra = view.getUint16(offset + 28, true);
    const dataStart = offset + 30 + localNameLen + localExtra;
    entries.push({ name, data: zip.slice(dataStart, dataStart + size), crc, flags, method });
    pos += 46 + nameLen;
  }
  expect(pos).toBe(centralStart + centralSize);
  return { count, entries };
}

describe('crc32', () => {
  it('matches the standard check value', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
  });
  it('is zero for empty input', () => {
    expect(crc32(new Uint8Array(0))).toBe(0);
  });
});

describe('dosDateTime', () => {
  it('packs a local date and time', () => {
    const { time, date } = dosDateTime(new Date(2026, 11, 16, 13, 45, 30));
    expect(date).toBe(((2026 - 1980) << 9) | (12 << 5) | 16);
    expect(time).toBe((13 << 11) | (45 << 5) | 15);
  });
});

describe('createZip', () => {
  const files = [
    { path: 'a/readme.txt', content: 'hello, world' },
    { path: 'a/ünï-čödé.csv', content: '"café","€5"\n' },
    { path: 'bin.dat', content: new Uint8Array([0, 1, 2, 253, 254, 255]) },
    { path: 'empty.txt', content: '' },
  ];

  it('writes signatures and counts', () => {
    const zip = createZip(files, new Date(2026, 0, 1));
    const view = new DataView(zip.buffer);
    expect(view.getUint32(0, true)).toBe(0x04034b50);
    const eocd = zip.length - 22;
    expect(view.getUint32(eocd, true)).toBe(0x06054b50);
    expect(view.getUint16(eocd + 8, true)).toBe(4);
    expect(view.getUint16(eocd + 10, true)).toBe(4);
  });

  it('round-trips names and bytes, with UTF-8 flag and store method', () => {
    const zip = createZip(files);
    const { count, entries } = parseZip(zip);
    expect(count).toBe(files.length);
    const encoder = new TextEncoder();
    files.forEach((file, i) => {
      const expected = typeof file.content === 'string' ? encoder.encode(file.content) : file.content;
      expect(entries[i].name).toBe(file.path);
      expect(Array.from(entries[i].data)).toEqual(Array.from(expected));
      expect(entries[i].crc).toBe(crc32(expected));
      expect(entries[i].flags & 0x0800).toBe(0x0800);
      expect(entries[i].method).toBe(0);
    });
  });

  it('writes an empty archive', () => {
    const zip = createZip([]);
    expect(zip.length).toBe(22);
    expect(parseZip(zip).count).toBe(0);
  });

  it('rejects duplicate paths', () => {
    expect(() => createZip([{ path: 'a.txt', content: '1' }, { path: 'a.txt', content: '2' }])).toThrow(/Duplicate/);
  });

  it('rejects unsafe paths', () => {
    expect(() => createZip([{ path: '../evil.txt', content: '' }])).toThrow(/\.\./);
    expect(() => createZip([{ path: 'a/../../evil.txt', content: '' }])).toThrow(/\.\./);
    expect(() => createZip([{ path: '/abs.txt', content: '' }])).toThrow(/relative/);
    expect(() => createZip([{ path: '', content: '' }])).toThrow();
  });

  it('allows names that merely contain dots', () => {
    expect(() => createZip([{ path: 'a/..b/c...txt', content: '' }])).not.toThrow();
  });
});
