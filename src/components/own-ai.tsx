'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ArrowRight, Check, Copy, Plug } from 'lucide-react';
import { MCP_URL, OWN_AI_GUIDE_PATH } from '@/lib/ai-assistant-guide';
import { cn } from '@/lib/utils';

/** The connector address with a Copy button. */
export function CopyConnectorAddress({ className }: { className?: string }) {
  const [copied, setCopied] = useState(false);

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
    <div className={cn('flex items-center gap-2 max-w-xl', className)}>
      <code className="flex-1 px-3 py-2.5 bg-gray-50 border border-gray-200 rounded-lg text-sm break-all">{MCP_URL}</code>
      <button
        type="button"
        onClick={copy}
        className="px-3 py-2.5 text-sm font-medium border border-gray-200 rounded-lg hover:bg-gray-50 flex items-center gap-1.5 shrink-0"
      >
        {copied ? <><Check className="w-4 h-4 text-teal-600" aria-hidden="true" /> Copied</> : <><Copy className="w-4 h-4" aria-hidden="true" /> Copy</>}
      </button>
    </div>
  );
}

/** Short pitch for connecting your own assistant, linking to the guide. */
export function OwnAiCallout({ className, compact = false }: { className?: string; compact?: boolean }) {
  return (
    <div className={cn('flex flex-col sm:flex-row sm:items-center gap-3 rounded-xl border border-teal-200 bg-teal-50/60 px-4 py-3', className)}>
      <div className="flex items-start gap-3 flex-1 min-w-0">
        <div className="shrink-0 w-8 h-8 rounded-lg bg-white border border-teal-200 flex items-center justify-center">
          <Plug className="w-4 h-4 text-teal-600" aria-hidden="true" />
        </div>
        <div className="min-w-0">
          <p className="text-sm font-medium text-gray-900">Already use Claude, ChatGPT or another AI?</p>
          {!compact && (
            <p className="text-xs text-gray-600 mt-0.5">
              Connect it to HostFi and ask about your numbers there. Those questions don&apos;t count toward your monthly Ask AI limit, and it can only read your data.
            </p>
          )}
        </div>
      </div>
      <Link
        href={OWN_AI_GUIDE_PATH}
        className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-sm font-medium text-teal-700 bg-white border border-teal-200 rounded-lg hover:bg-teal-50 shrink-0"
      >
        Connect your AI <ArrowRight className="w-4 h-4" aria-hidden="true" />
      </Link>
    </div>
  );
}
