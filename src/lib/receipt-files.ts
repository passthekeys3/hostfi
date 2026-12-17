/**
 * Pure helpers for receipt files: what we accept, how object paths and ZIP
 * paths are built, and how file names are cleaned. No I/O here.
 *
 * Storage object path: {user_id}/{expense_id}/{timestamp}-{sanitized filename}
 * It is saved in expenses.receipt_url.
 */

export const RECEIPT_BUCKET = 'receipts';
/** Signed URLs for viewing or downloading a receipt live this long. */
export const RECEIPT_SIGNED_URL_SECONDS = 60;
/** Same limit as the bucket's file_size_limit (see 20261224_receipt_storage.sql). */
export const MAX_RECEIPT_BYTES = 10 * 1024 * 1024;
/** Total size of receipt files put into one CPA package ZIP. */
export const MAX_PACKAGE_RECEIPT_BYTES = 200 * 1024 * 1024;

/** Same list as the bucket's allowed_mime_types. */
export const ALLOWED_RECEIPT_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
  'application/pdf',
] as const;
export type ReceiptMimeType = (typeof ALLOWED_RECEIPT_TYPES)[number];

/** Value for an <input type="file" accept="...">. */
export const RECEIPT_ACCEPT = [...ALLOWED_RECEIPT_TYPES, '.heif', '.jpg', '.jpeg', '.png', '.webp', '.heic', '.pdf'].join(',');

const EXTENSION_TYPES: Record<string, ReceiptMimeType> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  heic: 'image/heic',
  heif: 'image/heic',
  pdf: 'application/pdf',
};

const TYPE_EXTENSIONS: Record<ReceiptMimeType, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'application/pdf': 'pdf',
};

export interface ReceiptFileInfo {
  name: string;
  type: string;
  size: number;
}

export type ReceiptValidation =
  | { ok: true; mimeType: ReceiptMimeType }
  | { ok: false; error: string };

function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 && dot < name.length - 1 ? name.slice(dot + 1).toLowerCase() : '';
}

/**
 * The accepted MIME type for a file, or null. Browsers often report an empty
 * type for HEIC and for files from some phones, so fall back to the extension.
 */
export function resolveReceiptType(file: Pick<ReceiptFileInfo, 'name' | 'type'>): ReceiptMimeType | null {
  const type = (file.type || '').toLowerCase();
  if ((ALLOWED_RECEIPT_TYPES as readonly string[]).includes(type)) return type as ReceiptMimeType;
  if (type === 'image/heif') return 'image/heic';
  if (type === '' || type === 'application/octet-stream') return EXTENSION_TYPES[extensionOf(file.name)] ?? null;
  return null;
}

/** Checks type and size. Used in the browser before upload; the bucket enforces the same limits. */
export function validateReceiptFile(file: ReceiptFileInfo): ReceiptValidation {
  const mimeType = resolveReceiptType(file);
  if (!mimeType) return { ok: false, error: 'Use a JPG, PNG, WebP or HEIC image, or a PDF.' };
  if (!Number.isFinite(file.size) || file.size <= 0) return { ok: false, error: 'This file is empty.' };
  if (file.size > MAX_RECEIPT_BYTES) {
    return { ok: false, error: `This file is too large. The limit is ${MAX_RECEIPT_BYTES / (1024 * 1024)} MB.` };
  }
  return { ok: true, mimeType };
}

/** File extension (no dot) for a saved receipt: from the object path when it is a known one, else from the type. */
export function receiptExtension(pathOrName: string, mimeType?: string): string {
  const ext = extensionOf(pathOrName);
  if (ext && EXTENSION_TYPES[ext]) return ext === 'jpeg' ? 'jpg' : ext === 'heif' ? 'heic' : ext;
  if (mimeType && (ALLOWED_RECEIPT_TYPES as readonly string[]).includes(mimeType)) return TYPE_EXTENSIONS[mimeType as ReceiptMimeType];
  return 'bin';
}

const MAX_FILE_NAME_LENGTH = 100;

/**
 * Safe file name for a storage object: no folders, no control or special
 * characters, bounded length, extension kept. Never empty.
 */
export function sanitizeFileName(name: string): string {
  const base = (name || '').split(/[\\/]/).pop() ?? '';
  const ext = extensionOf(base);
  const stem = ext ? base.slice(0, base.length - ext.length - 1) : base;
  const clean = (value: string) =>
    value
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^A-Za-z0-9._-]+/g, '_')
      .replace(/\.{2,}/g, '.')
      .replace(/_{2,}/g, '_')
      .replace(/^[._-]+|[._-]+$/g, '');
  const cleanExt = clean(ext).slice(0, 10).toLowerCase();
  const cleanStem = clean(stem).slice(0, MAX_FILE_NAME_LENGTH - (cleanExt ? cleanExt.length + 1 : 0)) || 'receipt';
  return cleanExt ? `${cleanStem}.${cleanExt}` : cleanStem;
}

function assertSegment(label: string, value: string): void {
  if (!value || /[/\\]/.test(value) || value === '.' || value === '..') throw new Error(`Invalid ${label} for receipt path`);
}

/** {user_id}/{expense_id}/{timestamp}-{sanitized filename} */
export function buildReceiptPath(args: { userId: string; expenseId: string; fileName: string; now?: Date }): string {
  assertSegment('user id', args.userId);
  assertSegment('expense id', args.expenseId);
  const timestamp = (args.now ?? new Date()).getTime();
  return `${args.userId}/${args.expenseId}/${timestamp}-${sanitizeFileName(args.fileName)}`;
}

export interface ParsedReceiptPath {
  userId: string;
  expenseId: string;
  fileName: string;
}

/** Splits a storage path. Null for anything that is not a three-part path (for example a legacy external URL). */
export function parseReceiptPath(path: string | null | undefined): ParsedReceiptPath | null {
  if (!path || path.includes('\\') || /^[a-z][a-z0-9+.-]*:/i.test(path)) return null;
  const parts = path.split('/');
  if (parts.length !== 3 || parts.some(p => !p || p === '.' || p === '..')) return null;
  return { userId: parts[0], expenseId: parts[1], fileName: parts[2] };
}

/** Name part of a stored path without the timestamp prefix, for showing to the user. */
export function receiptDisplayName(path: string): string {
  const parsed = parseReceiptPath(path);
  return parsed ? parsed.fileName.replace(/^\d+-/, '') : path;
}

// ---------------------------------------------------------------------------
// CPA package paths
// ---------------------------------------------------------------------------

/** One safe path segment for a ZIP: letters, digits, dot, dash, underscore. */
export function sanitizeZipSegment(value: string | null | undefined, fallback: string, maxLength = 60): string {
  const cleaned = (value ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, maxLength)
    .replace(/_+$/g, '');
  return cleaned || fallback;
}

/**
 * `receipts/<property>/<date>_<vendor>_<amount>.<ext>`, relative to the package
 * folder. `used` holds the lower-cased paths already taken; a numeric suffix
 * keeps names unique, and the chosen path is added to it.
 */
export function receiptZipPath(
  args: { propertyName: string | null | undefined; date: string; vendor: string | null | undefined; amount: number; ext: string },
  used: Set<string>
): string {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(args.date) ? args.date : 'undated';
  const amount = Number.isFinite(args.amount) ? Math.abs(args.amount).toFixed(2) : '0.00';
  const ext = sanitizeZipSegment(args.ext, 'bin', 10).toLowerCase();
  const folder = sanitizeZipSegment(args.propertyName, 'Unknown_property');
  const stem = `${date}_${sanitizeZipSegment(args.vendor, 'unknown_vendor', 40)}_${amount}`;
  let path = `receipts/${folder}/${stem}.${ext}`;
  for (let n = 2; used.has(path.toLowerCase()); n++) path = `receipts/${folder}/${stem}-${n}.${ext}`;
  used.add(path.toLowerCase());
  return path;
}
