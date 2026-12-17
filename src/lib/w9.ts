/**
 * Vendor W-9 collection by file upload. Pure helpers shared by the API routes,
 * the public upload page and the 1099-NEC page. HostFi never asks for, receives
 * or stores a typed SSN or EIN: the vendor uploads their completed form and only
 * the file reference and status are kept.
 */
import { createHash, randomBytes } from 'crypto';
import { escapeHtml } from './escape-html';
import type { VendorTaxProfile } from './nec-1099';
import { W9_MAX_BYTES, W9_TOO_LARGE_MESSAGE } from './w9-limits';

export { W9_MAX_BYTES, W9_MAX_SIZE_LABEL, W9_TOO_LARGE_MESSAGE } from './w9-limits';
export const W9_BUCKET = 'w9-forms';
export const W9_LINK_TTL_DAYS = 30;
export const W9_SIGNED_URL_SECONDS = 60;
export const W9_OFFICIAL_FORM_URL = 'https://www.irs.gov/pub/irs-pdf/fw9.pdf';
export const W9_INVALID_LINK_MESSAGE = 'This link is no longer valid.';

export type W9Status = 'requested' | 'received' | 'cancelled';

export interface W9RequestRow {
  id: string;
  vendor_key: string;
  vendor_name: string;
  vendor_email?: string | null;
  status: W9Status;
  requested_at: string;
  received_at: string | null;
  expires_at: string;
}

// ---------------------------------------------------------------------------
// Tokens
// ---------------------------------------------------------------------------

/** 32 random bytes as base64url (43 characters). Only the SHA-256 hash is stored. */
export function generateW9Token(): { token: string; hash: string } {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: hashW9Token(token) };
}

export function hashW9Token(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

/** Cheap shape check so garbage never reaches the database. */
export function isPlausibleW9Token(token: string): boolean {
  return /^[A-Za-z0-9_-]{43}$/.test(token);
}

export function appBaseUrl(): string {
  return (process.env.NEXT_PUBLIC_APP_URL || 'https://hostfi.ai').replace(/\/+$/, '');
}

export function w9Link(token: string, base: string = appBaseUrl()): string {
  return `${base.replace(/\/+$/, '')}/w9/${token}`;
}

export function w9ExpiryFrom(now: Date, days: number = W9_LINK_TTL_DAYS): Date {
  return new Date(now.getTime() + days * 24 * 60 * 60 * 1000);
}

// ---------------------------------------------------------------------------
// Request state
// ---------------------------------------------------------------------------

export type W9RequestState = 'open' | 'received' | 'cancelled' | 'expired';

/** A request is only usable while it is 'requested' and not past its expiry. */
export function w9RequestState(
  row: { status: string; expires_at: string },
  now: Date = new Date()
): W9RequestState {
  if (row.status === 'received') return 'received';
  if (row.status === 'cancelled') return 'cancelled';
  if (row.status !== 'requested') return 'cancelled';
  const expires = new Date(row.expires_at).getTime();
  if (!Number.isFinite(expires) || expires <= now.getTime()) return 'expired';
  return 'open';
}

export function isW9LinkUsable(
  row: { status: string; expires_at: string } | null | undefined,
  now: Date = new Date()
): boolean {
  return Boolean(row) && w9RequestState(row!, now) === 'open';
}

// ---------------------------------------------------------------------------
// Upload validation
// ---------------------------------------------------------------------------

export interface W9FileType {
  ext: 'pdf' | 'jpg' | 'png' | 'heic';
  mime: 'application/pdf' | 'image/jpeg' | 'image/png' | 'image/heic';
}

const HEIC_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1']);

/** Identify the file by its leading bytes, never by the name or the browser-reported type. */
export function detectW9FileType(bytes: Uint8Array): W9FileType | null {
  const startsWith = (sig: number[], offset = 0) =>
    bytes.length >= offset + sig.length && sig.every((b, i) => bytes[offset + i] === b);

  if (startsWith([0x25, 0x50, 0x44, 0x46])) return { ext: 'pdf', mime: 'application/pdf' }; // %PDF
  if (startsWith([0xff, 0xd8, 0xff])) return { ext: 'jpg', mime: 'image/jpeg' };
  if (startsWith([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { ext: 'png', mime: 'image/png' };
  if (startsWith([0x66, 0x74, 0x79, 0x70], 4) && bytes.length >= 12) { // "ftyp" at offset 4
    const brand = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
    if (HEIC_BRANDS.has(brand)) return { ext: 'heic', mime: 'image/heic' };
  }
  return null;
}

export type W9UploadCheck =
  | { ok: true; type: W9FileType }
  | { ok: false; error: string };

export function validateW9Upload(bytes: Uint8Array): W9UploadCheck {
  if (bytes.length === 0) return { ok: false, error: 'The file is empty.' };
  if (bytes.length > W9_MAX_BYTES) return { ok: false, error: W9_TOO_LARGE_MESSAGE };
  const type = detectW9FileType(bytes);
  if (!type) return { ok: false, error: 'Upload a PDF, JPEG, PNG or HEIC file.' };
  return { ok: true, type };
}

/** Keep a readable name for the owner without letting path characters or markup through. */
export function sanitizeW9FileName(name: string | null | undefined): string {
  const base = (name || '').split(/[\\/]/).pop() || '';
  const cleaned = base.replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '').trim().slice(0, 120);
  return cleaned || 'w9';
}

export function w9StoragePath(userId: string, requestId: string, ext: string, now: Date = new Date()): string {
  return `${userId}/${requestId}/${now.getTime()}.${ext}`;
}

/** A stored path is only served to the user and request it was written for. */
export function ownsW9StoragePath(userId: string, requestId: string, path: string | null | undefined): boolean {
  if (!path) return false;
  if (path.includes('..')) return false;
  return path.startsWith(`${userId}/${requestId}/`);
}

// ---------------------------------------------------------------------------
// Vendor status
// ---------------------------------------------------------------------------

export function isValidVendorEmail(value: string): boolean {
  return value.length <= 254 && /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(value);
}

/**
 * Adds received W-9 uploads to the manually kept vendor_tax_profiles flags.
 * A vendor counts as "W-9 on file" if either source says so.
 */
export function mergeReceivedW9(
  profiles: VendorTaxProfile[],
  requests: Array<{ vendor_key: string; status: string }>
): VendorTaxProfile[] {
  const received = new Set(requests.filter(r => r.status === 'received').map(r => r.vendor_key));
  const merged = profiles.map(p => (received.has(p.vendorKey) ? { ...p, w9OnFile: true } : p));
  const known = new Set(profiles.map(p => p.vendorKey));
  for (const key of received) {
    if (!known.has(key)) merged.push({ vendorKey: key, w9OnFile: true, tinLast4: null });
  }
  return merged;
}

export type VendorW9Summary =
  | { kind: 'none' }
  | { kind: 'requested'; requestId: string; date: string; expired: boolean }
  | { kind: 'received'; requestId: string; date: string };

/** Newest received upload wins; otherwise the newest request that is still open (or expired). */
export function summarizeW9ByVendor(
  requests: W9RequestRow[],
  now: Date = new Date()
): Map<string, VendorW9Summary> {
  const out = new Map<string, VendorW9Summary>();
  const sorted = [...requests].sort((a, b) => b.requested_at.localeCompare(a.requested_at));
  for (const r of sorted) {
    const current = out.get(r.vendor_key);
    const state = w9RequestState(r, now);
    if (state === 'received') {
      const date = r.received_at || r.requested_at;
      if (!current || current.kind !== 'received' || date > current.date) {
        out.set(r.vendor_key, { kind: 'received', requestId: r.id, date });
      }
    } else if ((state === 'open' || state === 'expired') && !current) {
      out.set(r.vendor_key, { kind: 'requested', requestId: r.id, date: r.requested_at, expired: state === 'expired' });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Names and emails
// ---------------------------------------------------------------------------

/** Who is asking: the host's name, else a property name, else a generic label. Never their email. */
export function w9HostDisplayName(fullName: string | null | undefined, propertyName?: string | null): string {
  return fullName?.trim() || propertyName?.trim() || 'A HostFi user';
}

export interface W9Email {
  subject: string;
  html: string;
}

const emailShell = (body: string) =>
  `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:15px;line-height:1.5;color:#111827;max-width:520px;">${body}</div>`;

export function w9RequestEmail(opts: { hostName: string; vendorName: string; link: string; expiresAt: Date }): W9Email {
  const host = escapeHtml(opts.hostName);
  const vendor = escapeHtml(opts.vendorName);
  const link = escapeHtml(opts.link);
  const expires = escapeHtml(opts.expiresAt.toISOString().slice(0, 10));
  return {
    subject: `${opts.hostName.replace(/[\r\n]+/g, ' ')} is asking for a W-9`,
    html: emailShell(`
<p>Hi ${vendor},</p>
<p>${host} uses HostFi for bookkeeping and has asked you for a completed Form W-9. A W-9 gives them the information they need to report payments to you to the IRS.</p>
<p><a href="${link}">Upload your completed W-9</a></p>
<p style="color:#6b7280;font-size:13px;">The link works until ${expires}. You upload a PDF or photo of the signed form. Do not type your Social Security or employer ID number into an email or reply to this message.</p>
<p style="color:#6b7280;font-size:13px;">If you were not expecting this, you can ignore it.</p>`),
  };
}

export function w9ReceivedEmail(opts: { vendorName: string; dashboardUrl: string }): W9Email {
  const vendor = escapeHtml(opts.vendorName);
  const url = escapeHtml(opts.dashboardUrl);
  return {
    subject: `${opts.vendorName.replace(/[\r\n]+/g, ' ')} uploaded a W-9`,
    html: emailShell(`
<p>${vendor} uploaded a W-9.</p>
<p>It is stored privately in HostFi and the vendor is now marked "W-9 on file". <a href="${url}">Open the 1099-NEC page</a> to view it.</p>`),
  };
}
