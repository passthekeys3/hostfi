"use client";

import { useState } from "react";
import Link from "next/link";
import { ExternalLink, Gauge, Lock, MessageSquare, Sparkles } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { UpgradeGate } from "@/components/upgrade-gate";
import { CopyConnectorAddress } from "@/components/own-ai";
import { ASSISTANT_GUIDES, OWN_AI_EXAMPLE_PROMPTS } from "@/lib/ai-assistant-guide";
import { cn } from "@/lib/utils";

const BENEFITS = [
  {
    icon: Gauge,
    title: "Doesn't use your Ask AI questions",
    text: "Your assistant does the thinking on the plan you already pay for, so these questions never count toward your monthly Ask AI limit.",
  },
  {
    icon: Sparkles,
    title: "Longer, richer conversations",
    text: "Follow-up questions, charts, and comparisons alongside your other files and notes, in the app you already use.",
  },
  {
    icon: Lock,
    title: "Read-only and yours to remove",
    text: "It can read your properties, income, expenses and tax numbers, never change them. Remove it from Settings at any time.",
  },
];

function Step({ number, title, children }: { number: number; title: string; children: React.ReactNode }) {
  return (
    <section className="bg-white rounded-2xl border border-gray-200 shadow-sm p-5 sm:p-6">
      <div className="flex items-start gap-4">
        <div className="shrink-0 w-8 h-8 rounded-full bg-teal-600 text-white text-sm font-semibold flex items-center justify-center" aria-hidden="true">
          {number}
        </div>
        <div className="flex-1 min-w-0 space-y-3">
          <h2 className="text-base font-semibold text-gray-900">
            <span className="sr-only">Step {number}: </span>{title}
          </h2>
          {children}
        </div>
      </div>
    </section>
  );
}

export default function ConnectAiPage() {
  const [selected, setSelected] = useState(ASSISTANT_GUIDES[0].id);
  const guide = ASSISTANT_GUIDES.find(g => g.id === selected) ?? ASSISTANT_GUIDES[0];

  return (
    <UpgradeGate feature="mcp-connector">
      <div className="space-y-6 sm:space-y-8 pb-24 lg:pb-6 max-w-3xl">
        <PageHeader
          title="Use your own AI"
          subtitle="Connect Claude, ChatGPT or another assistant to HostFi and ask about your numbers there."
        />

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {BENEFITS.map(({ icon: Icon, title, text }) => (
            <div key={title} className="rounded-xl border border-teal-100 bg-teal-50/50 p-4">
              <Icon className="w-5 h-5 text-teal-600 mb-2" aria-hidden="true" />
              <p className="text-sm font-semibold text-gray-900">{title}</p>
              <p className="text-xs text-gray-600 mt-1 leading-relaxed">{text}</p>
            </div>
          ))}
        </div>

        <Step number={1} title="Copy the connector address">
          <CopyConnectorAddress />
        </Step>

        <Step number={2} title="Add it in your assistant">
          <div role="tablist" aria-label="Choose your assistant" className="flex flex-wrap gap-2">
            {ASSISTANT_GUIDES.map(g => (
              <button
                key={g.id}
                type="button"
                role="tab"
                id={`tab-${g.id}`}
                aria-selected={g.id === selected}
                aria-controls={`panel-${g.id}`}
                onClick={() => setSelected(g.id)}
                className={cn(
                  "px-3.5 py-2 text-sm font-medium rounded-lg border transition-colors",
                  g.id === selected
                    ? "bg-teal-600 text-white border-teal-600"
                    : "bg-white text-gray-700 border-gray-200 hover:bg-gray-50"
                )}
              >
                {g.name}
              </button>
            ))}
          </div>
          <div role="tabpanel" id={`panel-${guide.id}`} aria-labelledby={`tab-${guide.id}`} className="space-y-3">
            <ol className="list-decimal pl-5 space-y-1.5 text-sm text-gray-700">
              {guide.steps.map(step => <li key={step}>{step}</li>)}
            </ol>
            <p className="text-xs text-gray-500">{guide.note}</p>
            {guide.helpUrl && (
              <a href={guide.helpUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:underline">
                {guide.name} help page <ExternalLink className="w-3 h-3" aria-hidden="true" />
              </a>
            )}
          </div>
          <p className="text-xs text-gray-500">Menus change often. If you can&apos;t find the option, search your assistant&apos;s help for &quot;custom connector&quot; or &quot;MCP&quot;.</p>
        </Step>

        <Step number={3} title="Sign in to HostFi and approve">
          <p className="text-sm text-gray-700">
            Your assistant opens a HostFi page that shows which app is asking. It shows a warning if HostFi doesn&apos;t recognize the app; only approve one you just added yourself. Approving gives read-only access. Nothing can be changed or deleted.
          </p>
        </Step>

        <Step number={4} title="Ask away">
          <p className="text-sm text-gray-700">Mention HostFi in your question so the assistant knows to use it. For example:</p>
          <ul className="space-y-2">
            {OWN_AI_EXAMPLE_PROMPTS.map(prompt => (
              <li key={prompt} className="flex items-start gap-2 text-sm text-gray-700">
                <MessageSquare className="w-4 h-4 text-teal-500 mt-0.5 shrink-0" aria-hidden="true" />
                <span>&ldquo;{prompt}&rdquo;</span>
              </li>
            ))}
          </ul>
        </Step>

        <p className="text-sm text-gray-500">
          See or remove connected assistants in{" "}
          <Link href="/dashboard/settings#ai-assistants" className="font-medium text-teal-700 hover:underline">Settings</Link>.
          Prefer to stay in HostFi? <Link href="/dashboard/ask" className="font-medium text-teal-700 hover:underline">Ask AI</Link> works too.
        </p>
      </div>
    </UpgradeGate>
  );
}
