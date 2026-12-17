import type { Metadata } from "next";
import { getServiceClient } from "@/lib/supabase/service";
import { findOpenW9Request, w9HostName } from "@/lib/w9-server";
import { W9_INVALID_LINK_MESSAGE, W9_MAX_SIZE_LABEL, W9_OFFICIAL_FORM_URL } from "@/lib/w9";
import { W9UploadForm } from "./upload-form";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Upload your W-9",
  robots: { index: false, follow: false, nocache: true },
  referrer: "no-referrer",
};

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className="min-h-screen flex items-center justify-center px-4 py-10 bg-gray-50">
      <div className="w-full max-w-md bg-white border border-gray-200 rounded-2xl p-6 sm:p-8 space-y-5">
        <span className="text-lg font-bold tracking-tight text-gray-900">HostFi</span>
        {children}
      </div>
    </main>
  );
}

export default async function W9Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const service = getServiceClient();
  const found = service ? await findOpenW9Request(service, token) : null;

  if (!service || !found) {
    return (
      <Shell>
        <h1 className="text-xl font-semibold text-gray-900">{W9_INVALID_LINK_MESSAGE}</h1>
        <p className="text-sm text-gray-600">Ask the person who sent it for a new link.</p>
      </Shell>
    );
  }

  const hostName = await w9HostName(service, found.user_id);

  return (
    <Shell>
      <div className="space-y-2">
        <h1 className="text-xl font-semibold text-gray-900">Upload your W-9</h1>
        <p className="text-sm text-gray-600">
          {hostName} asked {found.vendor_name} for a completed Form W-9.
        </p>
      </div>
      <ol className="text-sm text-gray-700 space-y-1 list-decimal pl-5">
        <li>
          Fill out and sign the{" "}
          <a href={W9_OFFICIAL_FORM_URL} target="_blank" rel="noopener noreferrer" className="text-teal-700 underline">
            official IRS Form W-9
          </a>
          .
        </li>
        <li>Upload a PDF or a clear photo of it below (up to {W9_MAX_SIZE_LABEL}).</li>
      </ol>
      <W9UploadForm token={token} />
      <p className="text-xs text-gray-500">
        Your form is stored privately and is only available to the person who requested it. You do not need to type
        your Social Security or employer ID number on this page.
      </p>
    </Shell>
  );
}
