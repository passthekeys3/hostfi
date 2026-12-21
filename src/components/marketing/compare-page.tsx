import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowRight, Check, X } from "lucide-react";
import Image from "next/image";

type CellValue = boolean | string;

export interface CompareFeature {
  feature: string;
  hostfi: CellValue;
  competitor: CellValue;
}

export interface ComparePageProps {
  /** Competitor display name, e.g. "Stessa". */
  name: string;
  /** URL slug under /compare. */
  slug: string;
  /** JSON-LD "name" field. */
  jsonLdName: string;
  /** JSON-LD "description" field (omitted from the JSON-LD when undefined). */
  jsonLdDescription?: string;
  /** Nav link target: "home" = "← Back to Home", "all" = "← All Comparisons". */
  backLink: "home" | "all";
  /** Paragraph under the h1. */
  intro: string;
  /** Text after the bold name in each "Quick Version" paragraph (include leading space). */
  summary: { competitor: string; hostfi: string };
  features: CompareFeature[];
  /** Responsive rows render a stacked card on mobile; simple rows use a plain grid. */
  responsiveRows?: boolean;
  /** Show the table header row on mobile too (default: desktop only). */
  alwaysShowHeader?: boolean;
  differences: { title: string; description: string }[];
  /** Verb in the competitor column heading ("Choose" by default). */
  chooseVerb?: string;
  chooseCompetitor: string[];
  chooseHostfi: string[];
  /** Optional page-specific section rendered between "Who Should Use What?" and the CTA. */
  extra?: ReactNode;
  /** Date the competitor's details were last checked against its own site, e.g. "December 21, 2026". */
  checked?: string;
  /** Questions phrased the way hosts ask AI assistants; rendered at the end and published as FAQPage data. */
  faq?: { q: string; a: string }[];
}

export function ComparePage({
  name,
  slug,
  jsonLdName,
  jsonLdDescription,
  backLink,
  intro,
  summary,
  features,
  responsiveRows = false,
  alwaysShowHeader = false,
  differences,
  chooseVerb = "Choose",
  chooseCompetitor,
  chooseHostfi,
  extra,
  checked,
  faq = [],
}: ComparePageProps) {
  const url = `https://hostfi.ai/compare/${slug}`;
  const webPage = {
    "@type": "WebPage",
    name: jsonLdName,
    ...(jsonLdDescription !== undefined ? { description: jsonLdDescription } : {}),
    url,
    breadcrumb: {
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Home", item: "https://hostfi.ai" },
        { "@type": "ListItem", position: 2, name: "Compare", item: "https://hostfi.ai/compare" },
        { "@type": "ListItem", position: 3, name: `HostFi vs ${name}` },
      ],
    },
  };
  const jsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      webPage,
      ...(faq.length
        ? [{
            "@type": "FAQPage",
            mainEntity: faq.map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })),
          }]
        : []),
    ],
  };
  const headerClass = alwaysShowHeader
    ? "grid grid-cols-3 bg-gray-50 border-b border-gray-200"
    : "hidden sm:grid grid-cols-3 bg-gray-50 border-b border-gray-200";

  return (
    <div className="min-h-screen bg-white">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }} />
      <nav className="border-b border-gray-100 bg-white/80 backdrop-blur-sm sticky top-0 z-50">
        <div className="max-w-4xl mx-auto px-6 py-4 flex items-center justify-between">
          <Link href="/" className="flex items-center gap-2.5">
            <Image src="/logo.svg" alt="HostFi" width={32} height={32} className="w-8 h-8" />
            <span className="font-bold text-lg text-gray-900">HostFi</span>
          </Link>
          <Link href={backLink === "home" ? "/" : "/compare"} className="text-sm text-gray-500 hover:text-gray-900 transition-colors">
            {backLink === "home" ? "← Back to Home" : "← All Comparisons"}
          </Link>
        </div>
      </nav>

      <div className="max-w-4xl mx-auto px-6 py-16">
        <div className="mb-12">
          <h1 className="text-3xl sm:text-4xl font-bold text-gray-900 mb-4">{`HostFi vs ${name}`}</h1>
          <p className="text-gray-600 text-lg leading-relaxed max-w-2xl">{intro}</p>
          <p className="text-sm text-gray-500 mt-3 max-w-2xl">
            Written by the HostFi team. We make HostFi, so read this with that in mind.{" "}
            {checked
              ? `${name} details were checked against its own website on ${checked}; check its site for anything newer.`
              : `${name} details come from its public pages; check its site for current prices and features.`}
          </p>
        </div>

        <div className="bg-gray-50 rounded-2xl p-6 mb-12">
          <h2 className="text-lg font-semibold text-gray-900 mb-4">The Quick Version</h2>
          <p className="text-gray-600 leading-relaxed">
            <strong>{name}</strong>{summary.competitor}
          </p>
          <p className="text-gray-600 leading-relaxed mt-3">
            <strong>HostFi</strong>{summary.hostfi}
          </p>
        </div>

        <div className="mb-12">
          <h2 className="text-xl font-bold text-gray-900 mb-6">Feature Comparison</h2>
          <div className="border border-gray-200 rounded-xl overflow-hidden">
            <div className={headerClass}>
              <div className="px-4 py-3 font-semibold text-gray-900">Feature</div>
              <div className="px-4 py-3 font-semibold text-gray-900 text-center">HostFi</div>
              <div className="px-4 py-3 font-semibold text-gray-900 text-center">{name}</div>
            </div>
            {features.map((f, i) => {
              const isLast = i === features.length - 1;
              return responsiveRows ? (
                <ResponsiveFeatureRow key={f.feature} name={name} {...f} isLast={isLast} />
              ) : (
                <SimpleFeatureRow key={f.feature} {...f} isLast={isLast} />
              );
            })}
          </div>
        </div>

        <div className="mb-12">
          <h2 className="text-xl font-bold text-gray-900 mb-6">Key Differences</h2>
          <div className="space-y-6">
            {differences.map((d) => (
              <DifferenceCard key={d.title} title={d.title} description={d.description} />
            ))}
          </div>
        </div>

        <div className="mb-12">
          <h2 className="text-xl font-bold text-gray-900 mb-6">Who Should Use What?</h2>
          <div className="grid md:grid-cols-2 gap-6">
            <div className="border border-gray-200 rounded-xl p-6">
              <h3 className="font-semibold text-gray-900 mb-3">{`${chooseVerb} ${name} if you...`}</h3>
              <BulletList items={chooseCompetitor} />
            </div>
            <div className="border-2 border-teal-200 bg-teal-50/30 rounded-xl p-6">
              <h3 className="font-semibold text-gray-900 mb-3">Choose HostFi if you...</h3>
              <BulletList items={chooseHostfi} />
            </div>
          </div>
        </div>

        {extra}

        {faq.length ? (
          <div className="mb-12">
            <h2 className="text-xl font-bold text-gray-900 mb-6">Questions</h2>
            <div className="space-y-6">
              {faq.map((f) => (
                <div key={f.q}>
                  <h3 className="font-semibold text-gray-900 mb-2">{f.q}</h3>
                  <p className="text-gray-600 text-sm leading-relaxed">{f.a}</p>
                </div>
              ))}
            </div>
          </div>
        ) : null}

        <div className="bg-gray-900 rounded-2xl p-8 text-center">
          <h2 className="text-2xl font-bold text-white mb-3">Ready to try HostFi?</h2>
          <p className="text-gray-400 mb-6 max-w-md mx-auto">Free for up to 3 properties. No credit card to start.</p>
          <Link href="/signup" className="inline-flex items-center gap-2 px-6 py-3 bg-white text-gray-900 font-medium rounded-xl text-sm hover:bg-gray-100 transition-colors">
            Get Started Free <ArrowRight className="w-4 h-4" />
          </Link>
        </div>
      </div>

      <footer className="border-t border-gray-100 px-6 py-8 mt-16">
        <div className="max-w-4xl mx-auto flex items-center justify-between text-xs text-gray-400">
          <p>© 2026 HostFi. All Rights Reserved.</p>
          <div className="flex gap-1">
            <Link href="/privacy" className="min-h-11 inline-flex items-center px-2 hover:text-gray-600">Privacy</Link>
            <Link href="/terms" className="min-h-11 inline-flex items-center px-2 hover:text-gray-600">Terms</Link>
            <Link href="/ai-info" className="min-h-11 inline-flex items-center px-2 hover:text-gray-600">AI info</Link>
          </div>
        </div>
      </footer>
    </div>
  );
}

function BulletList({ items }: { items: string[] }) {
  return (
    <ul className="space-y-2 text-gray-600 text-sm">
      {items.map((item) => (
        <li key={item}>{`• ${item}`}</li>
      ))}
    </ul>
  );
}

function Cell({ value, icon, text }: { value: CellValue; icon: string; text: string }) {
  if (typeof value !== "boolean") return <span className={text}>{value}</span>;
  return value ? <Check className={`${icon} text-teal-600`} /> : <X className={`${icon} text-gray-300`} />;
}

function SimpleFeatureRow({ feature, hostfi, competitor, isLast }: CompareFeature & { isLast: boolean }) {
  return (
    <div className={`grid grid-cols-3 ${!isLast ? "border-b border-gray-100" : ""}`}>
      <div className="px-4 py-3 text-gray-700 text-sm">{feature}</div>
      <div className="px-4 py-3 flex justify-center">
        <Cell value={hostfi} icon="w-5 h-5" text="text-sm text-teal-600 font-medium" />
      </div>
      <div className="px-4 py-3 flex justify-center">
        <Cell value={competitor} icon="w-5 h-5" text="text-sm text-gray-600" />
      </div>
    </div>
  );
}

function ResponsiveFeatureRow({ name, feature, hostfi, competitor, isLast }: CompareFeature & { name: string; isLast: boolean }) {
  return (
    <>
      <div className={`hidden sm:grid grid-cols-3 ${!isLast ? "border-b border-gray-100" : ""}`}>
        <div className="px-4 py-3 text-gray-700 text-sm">{feature}</div>
        <div className="px-4 py-3 flex justify-center">
          <Cell value={hostfi} icon="w-5 h-5" text="text-sm text-teal-600 font-medium" />
        </div>
        <div className="px-4 py-3 flex justify-center">
          <Cell value={competitor} icon="w-5 h-5" text="text-sm text-gray-600" />
        </div>
      </div>
      <div className={`sm:hidden p-4 ${!isLast ? "border-b border-gray-100" : ""}`}>
        <p className="font-medium text-sm text-gray-900 mb-2">{feature}</p>
        <div className="flex justify-between text-xs">
          <span className="flex items-center gap-1.5">
            <span className="text-gray-500">HostFi:</span>
            <Cell value={hostfi} icon="w-4 h-4" text="text-teal-600 font-medium" />
          </span>
          <span className="flex items-center gap-1.5">
            <span className="text-gray-500">{`${name}:`}</span>
            <Cell value={competitor} icon="w-4 h-4" text="text-gray-600" />
          </span>
        </div>
      </div>
    </>
  );
}

function DifferenceCard({ title, description }: { title: string; description: string }) {
  return (
    <div className="border-l-4 border-teal-500 pl-4">
      <h3 className="font-semibold text-gray-900 mb-2">{title}</h3>
      <p className="text-gray-600 text-sm leading-relaxed">{description}</p>
    </div>
  );
}
