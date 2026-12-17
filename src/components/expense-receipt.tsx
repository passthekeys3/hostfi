"use client";

import { useRef, useState } from "react";
import { Loader2, Paperclip } from "lucide-react";
import { RECEIPT_ACCEPT, parseReceiptPath, receiptDisplayName, validateReceiptFile } from "@/lib/receipt-files";
import { attachReceipt, detachReceipt, openReceipt } from "@/lib/receipt-storage";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

// Created at click time and used synchronously by openReceipt, which must open its tab inside the click.
function browserClient() {
  const supabase = createClient();
  if (!supabase) throw new Error("Database not configured.");
  return supabase;
}

/** Paperclip button for expense rows. Opens the receipt through a 60 second signed URL. */
export function ReceiptIconButton({ path, className }: { path: string | null; className?: string }) {
  const [busy, setBusy] = useState(false);
  if (!parseReceiptPath(path)) return null;
  return (
    <button
      type="button"
      aria-label="View receipt"
      title="View receipt"
      disabled={busy}
      onClick={async e => {
        e.stopPropagation();
        setBusy(true);
        try {
          await openReceipt(browserClient(), path as string);
        } catch (error) {
          alert(error instanceof Error ? error.message : "The receipt could not be opened.");
        } finally {
          setBusy(false);
        }
      }}
      className={cn("inline-flex items-center justify-center w-8 h-8 rounded-lg text-teal-700 hover:bg-teal-50 disabled:opacity-50 transition-colors", className)}
    >
      {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Paperclip className="w-4 h-4" />}
    </button>
  );
}

/** Attach, replace, view and remove a receipt on an existing expense. Changes apply right away. */
export function ExpenseReceiptField({
  expense,
  onChanged,
}: {
  expense: { id: string; user_id: string; receipt_url: string | null };
  onChanged: () => void;
}) {
  const [path, setPath] = useState<string | null>(expense.receipt_url);
  const [busy, setBusy] = useState<null | "upload" | "remove">(null);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const hasFile = !!parseReceiptPath(path);

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    const check = validateReceiptFile(file);
    if (!check.ok) { setError(check.error); return; }
    setBusy("upload");
    try {
      const next = await attachReceipt(browserClient(), { userId: expense.user_id, expenseId: expense.id, file, previousPath: path });
      setPath(next);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "The receipt could not be uploaded.");
    } finally {
      setBusy(null);
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  const handleRemove = async () => {
    if (!path || !confirm("Remove this receipt file?")) return;
    setError(null);
    setBusy("remove");
    try {
      await detachReceipt(browserClient(), { expenseId: expense.id, path });
      setPath(null);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "The receipt could not be removed.");
    } finally {
      setBusy(null);
    }
  };

  const linkClass = "px-3 py-2 text-sm font-medium text-teal-700 hover:bg-teal-50 rounded-lg transition-colors disabled:opacity-50 min-h-[44px]";
  return (
    <div>
      <label className="block text-xs font-medium text-gray-700 mb-1.5">Receipt</label>
      <div className="flex flex-wrap items-center gap-1 border border-gray-200 rounded-lg px-3 py-1.5">
        <Paperclip className="w-4 h-4 text-gray-400 shrink-0" aria-hidden="true" />
        <span className="text-sm text-gray-600 truncate min-w-0 flex-1">
          {hasFile ? receiptDisplayName(path as string) : "No receipt attached"}
        </span>
        {hasFile && (
          <button type="button" disabled={!!busy} className={linkClass} onClick={() => openReceipt(browserClient(), path as string).catch(err => setError(err instanceof Error ? err.message : "The receipt could not be opened."))}>
            View
          </button>
        )}
        <button type="button" disabled={!!busy} className={linkClass} onClick={() => inputRef.current?.click()}>
          {busy === "upload" ? "Uploading…" : hasFile ? "Replace" : "Attach"}
        </button>
        {hasFile && (
          <button type="button" disabled={!!busy} className={cn(linkClass, "text-red-600 hover:bg-red-50")} onClick={handleRemove}>
            {busy === "remove" ? "Removing…" : "Remove"}
          </button>
        )}
        <input ref={inputRef} type="file" accept={RECEIPT_ACCEPT} className="sr-only" tabIndex={-1} onChange={e => handleFile(e.target.files?.[0])} />
      </div>
      {error && <p role="alert" className="mt-1.5 text-xs text-red-600">{error}</p>}
      <p className="mt-1.5 text-xs text-gray-500">JPG, PNG, WebP, HEIC or PDF, up to 10 MB. Receipt changes are saved right away.</p>
    </div>
  );
}
