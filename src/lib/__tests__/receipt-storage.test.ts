import { describe, it, expect, vi, beforeEach } from 'vitest';
import { attachReceipt, detachReceipt, removeReceiptObject, uploadReceipt, getReceiptSignedUrl } from '../receipt-storage';

function makeClient(opts: { uploadError?: unknown; updateError?: unknown; removeError?: unknown } = {}) {
  const upload = vi.fn(async () => ({ error: opts.uploadError ?? null }));
  const remove = vi.fn(async () => ({ error: opts.removeError ?? null }));
  const createSignedUrl = vi.fn(async () => ({ data: { signedUrl: 'https://signed.test/x' }, error: null }));
  const eq = vi.fn(async () => ({ error: opts.updateError ?? null }));
  const update = vi.fn(() => ({ eq }));
  const from = vi.fn(() => ({ update }));
  const bucket = vi.fn(() => ({ upload, remove, createSignedUrl }));
  return { client: { storage: { from: bucket }, from } as never, upload, remove, createSignedUrl, update, eq, bucket };
}

const pdf = (name = 'a.pdf', size = 100) => new File([new Uint8Array(size)], name, { type: 'application/pdf' });

beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}); });

describe('uploadReceipt', () => {
  it('uploads to the receipts bucket under the user and expense folders', async () => {
    const m = makeClient();
    const path = await uploadReceipt(m.client, { userId: 'u1', expenseId: 'e1', file: pdf('My Receipt.pdf') });
    expect(m.bucket).toHaveBeenCalledWith('receipts');
    expect(path).toMatch(/^u1\/e1\/\d+-My_Receipt\.pdf$/);
    expect(m.upload).toHaveBeenCalledWith(path, expect.any(File), expect.objectContaining({ contentType: 'application/pdf', upsert: false }));
  });
  it('rejects bad files before calling Storage', async () => {
    const m = makeClient();
    await expect(uploadReceipt(m.client, { userId: 'u1', expenseId: 'e1', file: new File(['x'], 'a.gif', { type: 'image/gif' }) })).rejects.toThrow();
    await expect(uploadReceipt(m.client, { userId: 'u1', expenseId: 'e1', file: pdf('a.pdf', 11 * 1024 * 1024) })).rejects.toThrow(/too large/);
    expect(m.upload).not.toHaveBeenCalled();
  });
  it('turns a Storage error into a plain message', async () => {
    const m = makeClient({ uploadError: { message: 'row-level security' } });
    await expect(uploadReceipt(m.client, { userId: 'u1', expenseId: 'e1', file: pdf() })).rejects.toThrow('The receipt could not be uploaded. Try again.');
  });
});

describe('attachReceipt', () => {
  it('saves the path on the expense and removes the replaced file', async () => {
    const m = makeClient();
    const path = await attachReceipt(m.client, { userId: 'u1', expenseId: 'e1', file: pdf(), previousPath: 'u1/e1/1-old.pdf' });
    expect(m.update).toHaveBeenCalledWith({ receipt_url: path });
    expect(m.eq).toHaveBeenCalledWith('id', 'e1');
    expect(m.remove).toHaveBeenCalledWith(['u1/e1/1-old.pdf']);
  });
  it('removes the new upload when the expense update fails, and keeps the old file', async () => {
    const m = makeClient({ updateError: { message: 'nope' } });
    await expect(attachReceipt(m.client, { userId: 'u1', expenseId: 'e1', file: pdf(), previousPath: 'u1/e1/1-old.pdf' })).rejects.toThrow();
    expect(m.remove).toHaveBeenCalledTimes(1);
    expect(m.remove).not.toHaveBeenCalledWith(['u1/e1/1-old.pdf']);
  });
});

describe('detachReceipt / removeReceiptObject', () => {
  it('clears the column then deletes the object', async () => {
    const m = makeClient();
    await detachReceipt(m.client, { expenseId: 'e1', path: 'u1/e1/1-a.pdf' });
    expect(m.update).toHaveBeenCalledWith({ receipt_url: null });
    expect(m.remove).toHaveBeenCalledWith(['u1/e1/1-a.pdf']);
  });
  it('does not fail the caller when deletion fails, and logs it', async () => {
    const m = makeClient({ removeError: { message: 'x' } });
    await expect(removeReceiptObject(m.client, 'u1/e1/1-a.pdf')).resolves.toBeUndefined();
    expect(console.error).toHaveBeenCalled();
  });
  it('does nothing without a path', async () => {
    const m = makeClient();
    await removeReceiptObject(m.client, null);
    expect(m.remove).not.toHaveBeenCalled();
  });
});

describe('getReceiptSignedUrl', () => {
  it('asks for a 60 second link', async () => {
    const m = makeClient();
    await expect(getReceiptSignedUrl(m.client, 'u1/e1/1-a.pdf')).resolves.toBe('https://signed.test/x');
    expect(m.createSignedUrl).toHaveBeenCalledWith('u1/e1/1-a.pdf', 60);
  });
});
