"use client";

import { useState, useEffect, useCallback } from "react";
import { Check, ExternalLink, Shield, Unlink, FolderOpen } from "lucide-react";
import { GoogleModalShell, useGooglePickerAccessToken, deactivateGoogleConnection, formatRelativeTime } from "./GoogleModalShell";
import type { GoogleDriveModalProps } from "./types";
import { GooglePicker, type GooglePickerFile } from "@/components/google-picker";

export function GoogleDriveModal({ onClose, isConnected: initialConnected, onDisconnect }: GoogleDriveModalProps) {
  const [step] = useState<"connect" | "connected">(initialConnected ? "connected" : "connect");
  const [connectionInfo, setConnectionInfo] = useState<{
    folderUrl: string | null;
    folderName: string | null;
    lastBackup: string | null;
  } | null>(null);
  const [changingFolder, setChangingFolder] = useState(false);
  const accessToken = useGooglePickerAccessToken(initialConnected);

  // Load connection info and access token if connected
  useEffect(() => {
    if (initialConnected) {
      fetch("/api/integrations/google/connection")
        .then((res) => res.json())
        .then((data) => {
          if (data.drive?.connected) {
            setConnectionInfo({
              folderUrl: data.drive.folderUrl || null,
              folderName: data.drive.folderName || "HostFi",
              lastBackup: data.drive.lastBackup || null,
            });
          }
        })
        .catch(() => {});
    }
  }, [initialConnected]);

  const handleFolderSelect = useCallback(async (file: GooglePickerFile) => {
    setChangingFolder(true);
    try {
      const res = await fetch("/api/integrations/google/update-connection", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: "google_drive",
          metadata: {
            hostfi_folder_id: file.id,
            folder_url: file.url,
            folder_name: file.name,
          },
        }),
      });

      if (res.ok) {
        setConnectionInfo((prev) => ({
          ...prev,
          folderUrl: file.url,
          folderName: file.name,
          lastBackup: prev?.lastBackup || null,
        }));
      }
    } catch (err) {
      console.error("Failed to update folder:", err);
    }
    setChangingFolder(false);
  }, []);

  const handleDisconnect = () =>
    deactivateGoogleConnection("google_drive", "Google Drive", () => {
      onDisconnect?.();
      onClose();
    });

  return (
    <GoogleModalShell
      onClose={onClose}
      logoSrc="/logos/googledrive.svg"
      logoAlt="Google Drive"
      title="Connect Google Drive"
      subtitle="Auto-backup receipts & reports"
      subtitleClassName="text-xs text-gray-500 mt-0.5"
    >
          {step === "connect" && (
            <div className="space-y-6">
              <div className="space-y-3">
                <h4 className="text-sm font-semibold text-gray-900">Auto-organized file structure</h4>
                <div className="bg-gray-50 rounded-xl p-4 font-mono text-xs text-gray-600 space-y-1">
                  <p className="text-gray-900 font-semibold">HostFi/</p>
                  <p className="pl-4">[Your Property 1]/</p>
                  <p className="pl-8">2026-01/ receipts, invoices</p>
                  <p className="pl-8">2026-02/ receipts, invoices</p>
                  <p className="pl-4">[Your Property 2]/</p>
                  <p className="pl-8">2026-01/ ...</p>
                  <p className="pl-4">Reports/</p>
                  <p className="pl-8">Monthly-Summary-Jan-2026.pdf</p>
                </div>
              </div>
              <div className="flex items-start gap-2 p-3 bg-blue-50 rounded-lg border border-blue-100">
                <Shield className="w-4 h-4 text-blue-500 mt-0.5 shrink-0" />
                <p className="text-xs text-blue-700">HostFi uses Google OAuth. We only access the folder you choose.</p>
              </div>
              <a href="/api/integrations/google/auth" className="w-full py-3 text-sm font-semibold text-white bg-[#4285F4] hover:bg-[#3574D4] rounded-xl transition-colors flex items-center justify-center gap-2">
                Connect Google Account <ExternalLink className="w-4 h-4" />
              </a>
              <p className="text-center text-[10px] text-gray-400">You&apos;ll be redirected to Google to authorize access.</p>
            </div>
          )}

          {step === "connected" && (
            <div className="space-y-5">
              {/* Status banner */}
              <div className="flex items-center gap-3 p-4 bg-teal-50 rounded-xl border border-teal-100">
                <div className="w-10 h-10 bg-teal-500 rounded-full flex items-center justify-center shrink-0">
                  <Check className="w-5 h-5 text-white" />
                </div>
                <div>
                  <p className="text-sm font-semibold text-teal-900">Connected</p>
                  <p className="text-xs text-teal-700">Google Drive integration is active</p>
                </div>
              </div>

              {/* Current folder */}
              <div className="bg-gray-50 rounded-xl p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <div className="w-8 h-8 bg-[#4285F4] rounded-lg flex items-center justify-center">
                      <FolderOpen className="w-4 h-4 text-white" />
                    </div>
                    <div>
                      <p className="text-sm font-medium text-gray-900">
                        {connectionInfo?.folderName || "HostFi"}
                      </p>
                      <p className="text-xs text-gray-500">Backup folder</p>
                    </div>
                  </div>
                </div>
                
                <div className="flex items-center gap-2">
                  {connectionInfo?.folderUrl ? (
                    <a
                      href={connectionInfo.folderUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex-1 py-2.5 text-xs font-medium text-gray-700 bg-white border border-gray-200 rounded-xl hover:bg-gray-50 transition-colors flex items-center justify-center gap-1.5"
                    >
                      <ExternalLink className="w-3 h-3" /> Open in Drive
                    </a>
                  ) : (
                    <a
                      href="https://drive.google.com"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex-1 py-2.5 text-xs font-medium text-gray-700 bg-white border border-gray-200 rounded-xl hover:bg-gray-50 transition-colors flex items-center justify-center gap-1.5"
                    >
                      <ExternalLink className="w-3 h-3" /> Open Drive
                    </a>
                  )}
                  <GooglePicker
                    accessToken={accessToken || "pending"}
                    mode="folder"
                    onSelect={handleFolderSelect}
                    autoRefreshToken
                    buttonText={changingFolder ? "Changing..." : "Change Folder"}
                    className="flex-1 py-2.5 text-xs font-medium text-gray-700 bg-white border border-gray-200 rounded-xl hover:bg-gray-50 disabled:opacity-50 transition-colors flex items-center justify-center gap-1.5"
                  />
                </div>
              </div>

              {/* Connection details */}
              <div className="bg-gray-50 rounded-xl p-4 space-y-2">
                <div className="flex justify-between text-xs">
                  <span className="text-gray-500">Last backup</span>
                  <span className="font-medium text-gray-700">{formatRelativeTime(connectionInfo?.lastBackup || null)}</span>
                </div>
                <div className="flex justify-between text-xs">
                  <span className="text-gray-500">Organization</span>
                  <span className="font-medium text-gray-700">Property → Month</span>
                </div>
                <div className="flex justify-between text-xs">
                  <span className="text-gray-500">File types</span>
                  <span className="font-medium text-gray-700">Receipts, Reports</span>
                </div>
              </div>

              {/* Action buttons */}
              <div className="space-y-3">
                <button
                  onClick={handleDisconnect}
                  className="w-full py-3 text-sm font-medium text-red-600 bg-red-50 hover:bg-red-100 border border-red-200 rounded-xl transition-colors flex items-center justify-center gap-2"
                >
                  <Unlink className="w-4 h-4" /> Disconnect
                </button>
              </div>
            </div>
          )}
    </GoogleModalShell>
  );
}
