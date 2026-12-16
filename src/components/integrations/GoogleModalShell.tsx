"use client";

import { useState, useId, useEffect, type ReactNode } from "react";
import Image from "next/image";
import { X } from "lucide-react";
import { useFocusTrap } from "@/hooks/useFocusTrap";

/** Pre-loads the Google access token (when connected) so the Picker opens in one click. */
export function useGooglePickerAccessToken(isConnected: boolean | undefined) {
  const [accessToken, setAccessToken] = useState<string | null>(null);

  useEffect(() => {
    if (isConnected) {
      fetch("/api/integrations/google/access-token")
        .then((res) => res.json())
        .then((data) => {
          if (data.access_token) setAccessToken(data.access_token);
        })
        .catch(() => {});
    }
  }, [isConnected]);

  return accessToken;
}

/** Marks the current user's integration_connections row for `provider` inactive. */
export async function deactivateGoogleConnection(provider: string, label: string, onDone: () => void) {
  try {
    const { createClient } = await import("@/lib/supabase/client");
    const supabase = createClient();
    if (!supabase) return;
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;

    await supabase
      .from("integration_connections")
      .update({ active: false })
      .eq("user_id", user.id)
      .eq("provider", provider);

    onDone();
  } catch (error) {
    console.error(`Failed to disconnect ${label}:`, error);
  }
}

export function formatRelativeTime(iso: string | null) {
  if (!iso) return "Never";
  const date = new Date(iso);
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffMins = Math.floor(diffMs / 60000);
  if (diffMins < 1) return "Just now";
  if (diffMins < 60) return `${diffMins} minute${diffMins === 1 ? "" : "s"} ago`;
  const diffHours = Math.floor(diffMins / 60);
  if (diffHours < 24) return `${diffHours} hour${diffHours === 1 ? "" : "s"} ago`;
  return date.toLocaleDateString();
}

interface GoogleModalShellProps {
  onClose: () => void;
  logoSrc: string;
  logoAlt: string;
  title: string;
  subtitle: string;
  subtitleClassName: string;
  children: ReactNode;
}

export function GoogleModalShell({ onClose, logoSrc, logoAlt, title, subtitle, subtitleClassName, children }: GoogleModalShellProps) {
  const titleId = useId();
  const modalRef = useFocusTrap<HTMLDivElement>(true, { onEscape: onClose });

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4 bg-black/40 backdrop-blur-sm" onClick={onClose}>
      <div ref={modalRef} role="dialog" aria-modal="true" aria-labelledby={titleId} className="bg-white rounded-t-2xl sm:rounded-2xl shadow-xl w-full sm:max-w-lg max-h-[90vh] safe-area-bottom overflow-y-auto" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-6 py-4 border-b border-gray-100">
          <div className="flex items-center gap-3">
            <Image src={logoSrc} alt={logoAlt} width={40} height={40} className="rounded-xl object-contain" />
            <div>
              <h2 id={titleId} className="text-base font-semibold text-gray-900">{title}</h2>
              <p className={subtitleClassName}>{subtitle}</p>
            </div>
          </div>
          <button onClick={onClose} aria-label="Close modal" className="p-2 hover:bg-gray-100 rounded-lg transition-colors focus:outline-none focus:ring-2 focus:ring-teal-500/40"><X className="w-4 h-4 text-gray-400" aria-hidden="true" /></button>
        </div>

        <div className="px-6 py-5">
          {children}
        </div>
      </div>
    </div>
  );
}
