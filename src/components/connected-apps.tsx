'use client';

import { useCallback, useEffect, useState } from 'react';
import { Check, Copy, Loader2 } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';

interface Grant {
  clientId: string;
  name: string;
  uri: string;
  grantedAt: string;
}

const MCP_URL = 'https://hostfi.ai/api/mcp';

/** Settings card: how to connect an AI assistant, and the apps that already have read access. */
export function ConnectedApps() {
  const [grants, setGrants] = useState<Grant[] | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [revoking, setRevoking] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const supabase = createClient();
    if (!supabase) return;
    const { data, error: failure } = await supabase.auth.oauth.listGrants();
    if (failure || !data) {
      // The sign-in server for apps is not switched on (yet): hide the list, keep the instructions.
      setUnavailable(true);
      return;
    }
    setGrants(data.map(g => ({ clientId: g.client.id, name: g.client.name || 'Unnamed app', uri: g.client.uri, grantedAt: g.granted_at })));
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const revoke = async (grant: Grant) => {
    if (!confirm(`Remove ${grant.name}? It will stop being able to read your HostFi data.`)) return;
    const supabase = createClient();
    if (!supabase) return;
    setRevoking(grant.clientId);
    setError(null);
    const { error: failure } = await supabase.auth.oauth.revokeGrant({ clientId: grant.clientId });
    setRevoking(null);
    if (failure) {
      setError(`Could not remove ${grant.name}. Try again.`);
      return;
    }
    setGrants(prev => (prev ?? []).filter(g => g.clientId !== grant.clientId));
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(MCP_URL);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* the address is shown, so it can be copied by hand */
    }
  };

  return (
    <div className="bg-white rounded-2xl shadow-[0_2px_8px_rgba(0,0,0,0.08)] border border-gray-200/60 p-7 space-y-4">
      <h2 className="text-base font-semibold uppercase tracking-wide text-muted-foreground">AI assistants</h2>
      <p className="text-sm text-muted-foreground leading-relaxed">
        Let an AI assistant that supports connectors, such as Claude, read your HostFi numbers to answer questions about your properties, income, expenses and taxes. It can only read, never change anything. Part of the Pro plan.
      </p>
      <div>
        <label className="block text-sm font-medium mb-2">Connector address</label>
        <div className="flex items-center gap-2 max-w-xl">
          <code className="flex-1 px-3 py-2.5 bg-gray-50 border border-gray-200 rounded-lg text-sm break-all">{MCP_URL}</code>
          <button type="button" onClick={copy} className="px-3 py-2.5 text-sm font-medium border border-gray-200 rounded-lg hover:bg-gray-50 flex items-center gap-1.5">
            {copied ? <><Check className="w-4 h-4 text-teal-600" /> Copied</> : <><Copy className="w-4 h-4" /> Copy</>}
          </button>
        </div>
        <p className="text-xs text-muted-foreground mt-2">In your assistant, add a custom connector with this address, then sign in to HostFi and approve it.</p>
      </div>

      {!unavailable && (
        <div>
          <h3 className="text-sm font-medium mb-2">Connected apps</h3>
          {grants === null ? (
            <p className="text-sm text-muted-foreground flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Loading...</p>
          ) : grants.length === 0 ? (
            <p className="text-sm text-muted-foreground">No apps are connected.</p>
          ) : (
            <ul className="divide-y divide-gray-100 border border-gray-200 rounded-xl max-w-xl">
              {grants.map(g => (
                <li key={g.clientId} className="flex items-center justify-between gap-3 px-4 py-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium truncate">{g.name}</p>
                    <p className="text-xs text-muted-foreground">Read-only, connected {new Date(g.grantedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => revoke(g)}
                    disabled={revoking === g.clientId}
                    className="px-3 py-2 text-sm font-medium text-red-600 hover:bg-red-50 rounded-lg disabled:opacity-50"
                  >
                    {revoking === g.clientId ? 'Removing...' : 'Remove'}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {error && <p role="alert" className="text-sm text-rose-700 mt-2">{error}</p>}
        </div>
      )}
    </div>
  );
}
