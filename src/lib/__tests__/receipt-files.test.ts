import { describe, it, expect } from 'vitest';
import {
  MAX_RECEIPT_BYTES,
  buildReceiptPath,
  parseReceiptPath,
  receiptDisplayName,
  receiptExtension,
  receiptZipPath,
  resolveReceiptType,
  sanitizeFileName,
  sanitizeZipSegment,
  validateReceiptFile,
} from '../receipt-files';

describe('sanitizeFileName', () => {
  it('keeps safe names and extensions', () => {
    expect(sanitizeFileName('Receipt 2025-03-01.PDF')).toBe('Receipt_2025-03-01.pdf');
  });
  it('drops folders and traversal', () => {
    expect(sanitizeFileName('../../etc/passwd')).toBe('passwd');
    expect(sanitizeFileName('C:\\Users\\me\\scan.jpg')).toBe('scan.jpg');
  });
  it('removes control and special characters and accents', () => {
    expect(sanitizeFileName('caf\u00e9 \u0000<script>.png')).toBe('cafe_script.png');
  });
  it('never returns an empty name', () => {
    expect(sanitizeFileName('')).toBe('receipt');
    expect(sanitizeFileName('....')).toBe('receipt');
    expect(sanitizeFileName('.pdf')).toBe('pdf');
  });
  it('bounds the length and keeps the extension', () => {
    const name = sanitizeFileName(`${'a'.repeat(300)}.jpg`);
    expect(name.length).toBeLessThanOrEqual(100);
    expect(name.endsWith('.jpg')).toBe(true);
  });
});

describe('buildReceiptPath / parseReceiptPath', () => {
  const now = new Date('2025-03-01T12:00:00Z');
  it('builds {user}/{expense}/{timestamp}-{name}', () => {
    const path = buildReceiptPath({ userId: 'u1', expenseId: 'e1', fileName: 'My Receipt.jpg', now });
    expect(path).toBe(`u1/e1/${now.getTime()}-My_Receipt.jpg`);
  });
  it('rejects ids that could change the folder', () => {
    expect(() => buildReceiptPath({ userId: 'u1/..', expenseId: 'e1', fileName: 'a.jpg' })).toThrow();
    expect(() => buildReceiptPath({ userId: 'u1', expenseId: '', fileName: 'a.jpg' })).toThrow();
  });
  it('round trips', () => {
    const path = buildReceiptPath({ userId: 'u1', expenseId: 'e1', fileName: 'a b.pdf', now });
    expect(parseReceiptPath(path)).toEqual({ userId: 'u1', expenseId: 'e1', fileName: `${now.getTime()}-a_b.pdf` });
    expect(receiptDisplayName(path)).toBe('a_b.pdf');
  });
  it('does not treat urls or odd paths as storage paths', () => {
    expect(parseReceiptPath('https://x.test/r.pdf')).toBeNull();
    expect(parseReceiptPath(null)).toBeNull();
    expect(parseReceiptPath('a/b')).toBeNull();
    expect(parseReceiptPath('a/../c')).toBeNull();
    expect(parseReceiptPath('a/b/c/d')).toBeNull();
  });
});

describe('validateReceiptFile', () => {
  it('accepts the allowed types', () => {
    for (const type of ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf']) {
      expect(validateReceiptFile({ name: 'x', type, size: 1000 })).toEqual({ ok: true, mimeType: type });
    }
  });
  it('rejects other types', () => {
    expect(validateReceiptFile({ name: 'x.gif', type: 'image/gif', size: 1000 }).ok).toBe(false);
    expect(validateReceiptFile({ name: 'x.exe', type: 'application/x-msdownload', size: 1000 }).ok).toBe(false);
  });
  it('falls back to the extension when the browser gives no type (HEIC)', () => {
    expect(resolveReceiptType({ name: 'IMG_1.HEIC', type: '' })).toBe('image/heic');
    expect(resolveReceiptType({ name: 'a.heif', type: 'application/octet-stream' })).toBe('image/heic');
    expect(resolveReceiptType({ name: 'a.txt', type: '' })).toBeNull();
    expect(resolveReceiptType({ name: 'a.jpg', type: 'text/html' })).toBeNull();
  });
  it('enforces the size limit and rejects empty files', () => {
    expect(validateReceiptFile({ name: 'a.pdf', type: 'application/pdf', size: MAX_RECEIPT_BYTES }).ok).toBe(true);
    expect(validateReceiptFile({ name: 'a.pdf', type: 'application/pdf', size: MAX_RECEIPT_BYTES + 1 }).ok).toBe(false);
    expect(validateReceiptFile({ name: 'a.pdf', type: 'application/pdf', size: 0 }).ok).toBe(false);
  });
});

describe('receiptExtension', () => {
  it('uses the path extension, else the type', () => {
    expect(receiptExtension('1-a.JPEG')).toBe('jpg');
    expect(receiptExtension('1-a.pdf')).toBe('pdf');
    expect(receiptExtension('1-noext', 'image/png')).toBe('png');
    expect(receiptExtension('1-a.exe')).toBe('bin');
  });
});

describe('receiptZipPath', () => {
  it('builds receipts/<property>/<date>_<vendor>_<amount>.<ext>', () => {
    const used = new Set<string>();
    expect(receiptZipPath({ propertyName: 'Beach House', date: '2025-03-01', vendor: "Home Depot #12", amount: 120.5, ext: 'pdf' }, used))
      .toBe('receipts/Beach_House/2025-03-01_Home_Depot_12_120.50.pdf');
  });
  it('sanitizes hostile names so the path stays inside receipts/', () => {
    const path = receiptZipPath({ propertyName: '../../x\\y', date: '2025-03-01', vendor: '/etc/passwd', amount: 1, ext: '../pdf' }, new Set());
    expect(path).toBe('receipts/x_y/2025-03-01_etc_passwd_1.00.pdf');
    expect(path).not.toContain('..');
    expect(sanitizeZipSegment('  ', 'fallback')).toBe('fallback');
  });
  it('keeps names unique', () => {
    const used = new Set<string>();
    const args = { propertyName: 'P', date: '2025-03-01', vendor: 'V', amount: 10, ext: 'jpg' };
    expect(receiptZipPath(args, used)).toBe('receipts/P/2025-03-01_V_10.00.jpg');
    expect(receiptZipPath(args, used)).toBe('receipts/P/2025-03-01_V_10.00-2.jpg');
    expect(receiptZipPath({ ...args, vendor: 'v' }, used)).toBe('receipts/P/2025-03-01_v_10.00-3.jpg');
  });
  it('handles a missing vendor, property and date', () => {
    expect(receiptZipPath({ propertyName: null, date: '', vendor: null, amount: NaN, ext: 'png' }, new Set()))
      .toBe('receipts/Unknown_property/undated_unknown_vendor_0.00.png');
  });
});
