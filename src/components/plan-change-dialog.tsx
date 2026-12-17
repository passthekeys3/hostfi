"use client";

import { useId } from "react";
import { useFocusTrap } from "@/hooks/useFocusTrap";

interface PlanChangeDialogProps {
  open: boolean;
  title: string;
  lines: string[];
  confirmLabel: string;
  busy: boolean;
  onConfirm: () => void;
  onClose: () => void;
}

/** Confirm dialog shown before an in-app subscription plan or billing interval change. */
export function PlanChangeDialog({ open, title, lines, confirmLabel, busy, onConfirm, onClose }: PlanChangeDialogProps) {
  const titleId = useId();
  const modalRef = useFocusTrap<HTMLDivElement>(open, { onEscape: busy ? undefined : onClose });

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4 bg-black/40 backdrop-blur-sm"
      onClick={busy ? undefined : onClose}
    >
      <div
        ref={modalRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="bg-white rounded-t-2xl sm:rounded-2xl shadow-xl w-full sm:max-w-md max-h-[90vh] safe-area-bottom overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-6 py-4 border-b border-gray-100">
          <h2 id={titleId} className="text-base font-semibold text-gray-900">{title}</h2>
        </div>
        <div className="px-6 py-4 space-y-2">
          {lines.map((line, i) => (
            <p key={i} className="text-sm text-gray-600">{line}</p>
          ))}
        </div>
        <div className="flex justify-end gap-2 px-6 py-4 border-t border-gray-100">
          <button
            onClick={onClose}
            disabled={busy}
            className="px-4 py-2 text-sm font-medium text-gray-600 hover:text-gray-900 rounded-lg disabled:opacity-60"
          >
            Cancel
          </button>
          <button
            onClick={onConfirm}
            disabled={busy}
            className="px-4 py-2 text-sm font-semibold text-white bg-teal-500 hover:bg-teal-600 rounded-lg transition-colors disabled:opacity-60"
          >
            {busy ? "Updating..." : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
