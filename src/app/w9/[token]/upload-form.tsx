"use client";

import { useState } from "react";
import { CheckCircle2 } from "lucide-react";
import { W9_MAX_BYTES, W9_TOO_LARGE_MESSAGE } from "@/lib/w9-limits";

export function W9UploadForm({ token }: { token: string }) {
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) {
      setError("Choose a file to upload.");
      return;
    }
    if (file.size > W9_MAX_BYTES) {
      setError(W9_TOO_LARGE_MESSAGE);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const body = new FormData();
      body.append("file", file);
      const res = await fetch(`/api/w9/${encodeURIComponent(token)}`, { method: "POST", body });
      if (res.ok) {
        setDone(true);
      } else {
        const data = await res.json().catch(() => ({}));
        if (typeof data.error === "string") setError(data.error);
        // The hosting platform answers 413 with a non-JSON page when a body is too large.
        else if (res.status === 413) setError(W9_TOO_LARGE_MESSAGE);
        else setError("The upload failed. Please try again.");
      }
    } catch {
      setError("The upload failed. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <div className="flex items-start gap-3 bg-teal-50 border border-teal-200 rounded-xl p-4" role="status">
        <CheckCircle2 className="w-5 h-5 text-teal-600 shrink-0 mt-0.5" aria-hidden="true" />
        <p className="text-sm text-gray-800">Thank you. Your W-9 was uploaded. You can close this page.</p>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-3">
      <label htmlFor="w9-file" className="block text-sm font-medium text-gray-800">
        Completed W-9 (PDF, JPEG, PNG or HEIC)
      </label>
      <input
        id="w9-file"
        type="file"
        accept="application/pdf,image/jpeg,image/png,image/heic,.pdf,.jpg,.jpeg,.png,.heic"
        onChange={e => setFile(e.target.files?.[0] ?? null)}
        className="block w-full text-sm text-gray-700 border border-gray-200 rounded-lg p-2"
      />
      {error && <p className="text-sm text-red-700" role="alert">{error}</p>}
      <button
        type="submit"
        disabled={busy || !file}
        className="w-full px-4 py-2.5 text-sm font-medium text-white bg-gray-900 rounded-xl disabled:opacity-50 min-h-11"
      >
        {busy ? "Uploading…" : "Upload W-9"}
      </button>
    </form>
  );
}
