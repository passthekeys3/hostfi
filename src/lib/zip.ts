/**
 * Minimal dependency-free ZIP writer: "store" method (no compression),
 * table-based CRC-32, UTF-8 file names. Enough for a bundle of text files.
 * Limits: classic ZIP (no ZIP64), so at most 65,535 files and 4 GiB in total.
 */

export interface ZipFile {
  path: string;
  content: string | Uint8Array;
}

const CRC_TABLE: Uint32Array = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** MS-DOS date and time. DOS dates start in 1980 and have 2-second resolution. */
export function dosDateTime(date: Date): { time: number; date: number } {
  const year = Math.min(Math.max(date.getFullYear(), 1980), 2107);
  return {
    time: (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2),
    date: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  };
}

export function validateZipPaths(paths: string[]): void {
  const seen = new Set<string>();
  for (const path of paths) {
    if (!path) throw new Error('ZIP path is empty');
    if (path.startsWith('/')) throw new Error(`ZIP path must be relative: ${path}`);
    if (path.includes('\\')) throw new Error(`ZIP path must use forward slashes: ${path}`);
    if (path.split('/').some(part => part === '..')) throw new Error(`ZIP path must not contain "..": ${path}`);
    if (path.endsWith('/')) throw new Error(`ZIP path must be a file: ${path}`);
    if (seen.has(path)) throw new Error(`Duplicate ZIP path: ${path}`);
    seen.add(path);
  }
}

const UTF8_FLAG = 0x0800; // general purpose bit 11
const VERSION = 20;

export function createZip(files: ZipFile[], date: Date = new Date()): Uint8Array {
  validateZipPaths(files.map(f => f.path));
  if (files.length > 0xffff) throw new Error('Too many files for a ZIP without ZIP64');

  const encoder = new TextEncoder();
  const stamp = dosDateTime(date);
  const entries = files.map(file => {
    const name = encoder.encode(file.path);
    const data = typeof file.content === 'string' ? encoder.encode(file.content) : file.content;
    return { name, data, crc: crc32(data) };
  });

  let total = 22;
  for (const e of entries) total += 30 + e.name.length + e.data.length + 46 + e.name.length;
  if (total > 0xffffffff) throw new Error('ZIP is too large without ZIP64');

  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  let pos = 0;
  const offsets: number[] = [];

  for (const e of entries) {
    offsets.push(pos);
    view.setUint32(pos, 0x04034b50, true); // local file header
    view.setUint16(pos + 4, VERSION, true);
    view.setUint16(pos + 6, UTF8_FLAG, true);
    view.setUint16(pos + 8, 0, true); // store
    view.setUint16(pos + 10, stamp.time, true);
    view.setUint16(pos + 12, stamp.date, true);
    view.setUint32(pos + 14, e.crc, true);
    view.setUint32(pos + 18, e.data.length, true);
    view.setUint32(pos + 22, e.data.length, true);
    view.setUint16(pos + 26, e.name.length, true);
    view.setUint16(pos + 28, 0, true);
    pos += 30;
    out.set(e.name, pos);
    pos += e.name.length;
    out.set(e.data, pos);
    pos += e.data.length;
  }

  const centralStart = pos;
  entries.forEach((e, i) => {
    view.setUint32(pos, 0x02014b50, true); // central directory header
    view.setUint16(pos + 4, VERSION, true); // made by
    view.setUint16(pos + 6, VERSION, true); // needed
    view.setUint16(pos + 8, UTF8_FLAG, true);
    view.setUint16(pos + 10, 0, true);
    view.setUint16(pos + 12, stamp.time, true);
    view.setUint16(pos + 14, stamp.date, true);
    view.setUint32(pos + 16, e.crc, true);
    view.setUint32(pos + 20, e.data.length, true);
    view.setUint32(pos + 24, e.data.length, true);
    view.setUint16(pos + 28, e.name.length, true);
    view.setUint16(pos + 30, 0, true); // extra
    view.setUint16(pos + 32, 0, true); // comment
    view.setUint16(pos + 34, 0, true); // disk number
    view.setUint16(pos + 36, 0, true); // internal attrs
    view.setUint32(pos + 38, 0, true); // external attrs
    view.setUint32(pos + 42, offsets[i], true);
    pos += 46;
    out.set(e.name, pos);
    pos += e.name.length;
  });

  const centralSize = pos - centralStart;
  view.setUint32(pos, 0x06054b50, true); // end of central directory
  view.setUint16(pos + 4, 0, true);
  view.setUint16(pos + 6, 0, true);
  view.setUint16(pos + 8, entries.length, true);
  view.setUint16(pos + 10, entries.length, true);
  view.setUint32(pos + 12, centralSize, true);
  view.setUint32(pos + 16, centralStart, true);
  view.setUint16(pos + 20, 0, true);
  return out;
}
