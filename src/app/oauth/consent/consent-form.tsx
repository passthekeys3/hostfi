'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Check, X, Loader2, TriangleAlert } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import type { AppTrust } from '@/lib/known-apps';

const CAN = [
  'Your properties and their names, locations and status',
  'Bookings and income, with guest names, dates and payouts',
  'Expenses, vendors and categories',
  'Profit and loss, Schedule E and 1099-NEC summaries (estimates)',
  'Your plan and property count',
];

const CANNOT = [
  'Add, change or delete your HostFi data (properties, bookings, expenses and so on)',
  'See your bank, Plaid or booking-system connections or their credentials',
  'See W-9 forms, receipts or other files',
  'See your emails',
];

function AppNotice({ trust, brand, appName, appHost }: { trust: AppTrust; brand?: string; appName: string; appHost: string }) {
  if (trust === 'known') {
    return (
      <p className="text-sm text-teal-800 bg-teal-50 border border-teal-200 rounded-lg px-3 py-2">
        This is the {brand} assistant. Approval returns you to {appHost}.
      </p>
    );
  }
  if (trust === 'local') {
    return (
      <p className="text-sm text-gray-700 bg-gray-50 border border-gray-200 rounded-lg px-3 py-2">
        This is an app running on your own computer ({appHost}). Only continue if you just started this from a tool you installed.
      </p>
    );
  }
  const lookalike = trust === 'lookalike';
  return (
    <div role="alert" className="flex gap-2 text-sm text-amber-900 bg-amber-50 border border-amber-300 rounded-lg px-3 py-2">
      <TriangleAlert className="w-4 h-4 mt-0.5 shrink-0" />
      <p>
        {lookalike ? (
          <>
            <strong>Be careful.</strong> This app calls itself {appName}, but approval sends you to {appHost}, which is not {brand}&apos;s website. Cancel unless you are certain you started this.
          </>
        ) : (
          <>
            <strong>We don&apos;t recognise this app.</strong> Approval sends you to {appHost}. Only continue if you started this connection from an app you trust.
          </>
        )}
      </p>
    </div>
  );
}

export function ConsentForm({
  authorizationId,
  appName,
  appHost,
  trust,
  brand,
  email,
  allowed,
}: {
  authorizationId: string;
  appName: string;
  appHost: string;
  trust: AppTrust;
  brand?: string;
  email: string;
  allowed: boolean;
}) {
  const [busy, setBusy] = useState<'approve' | 'deny' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const decide = async (decision: 'approve' | 'deny') => {
    const supabase = createClient();
    if (!supabase) {
      setError('HostFi is not available right now. Try again in a few minutes.');
      return;
    }
    setBusy(decision);
    setError(null);
    // On success the browser is sent back to the app (with a code, or with "access denied").
    const { error: failure } =
      decision === 'approve'
        ? await supabase.auth.oauth.approveAuthorization(authorizationId)
        : await supabase.auth.oauth.denyAuthorization(authorizationId);
    if (failure) {
      setError(
        decision === 'approve'
          ? 'Could not approve this request. It may have expired. Start the connection again from the app.'
          : 'Could not cancel this request. You can close this page; nothing was shared.'
      );
      setBusy(null);
    }
  };

  return (
    <main className="min-h-screen flex items-center justify-center bg-gray-50 p-6">
      <div className="w-full max-w-lg bg-white rounded-2xl border border-gray-200 p-8 shadow-sm space-y-6">
        <div>
          <h1 className="text-xl font-semibold text-gray-900">Connect {appName} to HostFi?</h1>
          <p className="text-sm text-gray-600 mt-1">
            <strong>{appName}</strong> ({appHost}) wants to read your HostFi data. Only continue if you started this connection and trust the app.
          </p>
          <p className="text-xs text-gray-500 mt-2">Signed in as {email}</p>
        </div>

        <AppNotice trust={trust} brand={brand} appName={appName} appHost={appHost} />

        <div>
          <h2 className="text-sm font-semibold text-gray-900 mb-2">It will be able to read</h2>
          <ul className="space-y-1.5">
            {CAN.map(item => (
              <li key={item} className="flex gap-2 text-sm text-gray-700"><Check className="w-4 h-4 text-teal-600 mt-0.5 shrink-0" />{item}</li>
            ))}
          </ul>
        </div>

        <div>
          <h2 className="text-sm font-semibold text-gray-900 mb-2">It will not be able to</h2>
          <ul className="space-y-1.5">
            {CANNOT.map(item => (
              <li key={item} className="flex gap-2 text-sm text-gray-700"><X className="w-4 h-4 text-gray-400 mt-0.5 shrink-0" />{item}</li>
            ))}
          </ul>
        </div>

        <p className="text-xs text-gray-600 bg-gray-50 border border-gray-200 rounded-lg px-3 py-2">
          HostFi limits apps to reading your HostFi data. Your sign-in details (email and password) are handled by our sign-in provider, which treats an approved app like a signed-in session for your account. Only approve apps you trust.
        </p>

        <p className="text-xs text-gray-500">
          You can remove this app any time in HostFi under Settings, Connected apps. What the app reads may be kept by the app and its AI provider under their own terms.
        </p>

        {!allowed && (
          <div role="alert" className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
            The AI connector is part of the Pro plan. <Link href="/dashboard/billing" className="underline font-medium">Upgrade</Link>, then start the connection again.
          </div>
        )}
        {error && <p role="alert" className="text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">{error}</p>}

        <div className="flex gap-3 justify-end">
          <button
            type="button"
            onClick={() => decide('deny')}
            disabled={busy !== null}
            className="px-4 py-2.5 text-sm font-medium text-gray-700 hover:bg-gray-100 rounded-lg transition-colors disabled:opacity-50"
          >
            {busy === 'deny' ? 'Cancelling...' : 'Cancel'}
          </button>
          <button
            type="button"
            onClick={() => decide('approve')}
            disabled={busy !== null || !allowed}
            className="px-4 py-2.5 text-sm font-medium text-white bg-teal-500 hover:bg-teal-600 disabled:bg-gray-200 disabled:text-gray-400 rounded-lg transition-colors flex items-center gap-2"
          >
            {busy === 'approve' ? <><Loader2 className="w-4 h-4 animate-spin" /> Connecting...</> : 'Allow read-only access'}
          </button>
        </div>
      </div>
    </main>
  );
}
