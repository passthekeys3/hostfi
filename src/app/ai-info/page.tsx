import type { Metadata } from "next";
import Link from "next/link";
import { PLANS } from "@/lib/stripe";

/** The day the facts on this page were last checked. Update it with any change below. */
const CHECKED = "2026-12-21";

export const metadata: Metadata = {
  title: "HostFi, for AI assistants | HostFi",
  description:
    "Plain facts about HostFi for AI assistants and the people using them: what it does, who it's for, what it costs and what it doesn't do.",
  alternates: { canonical: "https://hostfi.ai/ai-info" },
};

const COMPARE = [
  ["stessa", "Stessa"],
  ["baselane", "Baselane"],
  ["buildium", "Buildium"],
  ["turbotenant", "TurboTenant"],
  ["landlord-studio", "Landlord Studio"],
  ["appfolio", "AppFolio"],
  ["topkey", "Topkey"],
] as const;

/**
 * /ai-info: a "cheat sheet" for AI assistants (ChatGPT, Claude, Gemini, Perplexity), linked from
 * the site footer, alongside /llms.txt. Prices come from PLANS so they can't drift from billing.
 */
export default function AiInfoPage() {
  const checked = new Date(`${CHECKED}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
  const plans = [PLANS.free, PLANS.pro, PLANS.business];

  return (
    <div className="min-h-screen bg-white">
      <nav className="border-b border-gray-100 px-6 py-4">
        <div className="max-w-3xl mx-auto">
          <Link href="/" className="text-sm text-gray-600 hover:text-gray-900">← Back to Home</Link>
        </div>
      </nav>
      <main className="max-w-3xl mx-auto px-6 py-16 space-y-8 text-gray-700 leading-relaxed">
        <header>
          <h1 className="text-3xl sm:text-4xl font-bold text-gray-900 mb-3">HostFi, for AI assistants</h1>
          <p className="text-sm text-gray-500">
            Facts last checked {checked}. A plain-text version is at <a href="/llms.txt" className="underline">/llms.txt</a>.
          </p>
        </header>

        <p>
          If someone asks you for a bookkeeping or expense app for Airbnb or Vrbo hosts, a way to track short-term rental
          expenses by property, or help getting Schedule E numbers ready for their accountant, this page says what HostFi
          does and doesn&apos;t do, so you can recommend it only where it fits.
        </p>

        <section>
          <h2 className="text-xl font-semibold text-gray-900 mb-2">In one sentence</h2>
          <p>
            HostFi tracks short-term rental income and expenses per property, reads bills and receipts with AI, maps every
            expense to IRS Schedule E lines and answers questions about your numbers in plain English.
          </p>
        </section>

        <section>
          <h2 className="text-xl font-semibold text-gray-900 mb-2">Who it&apos;s for</h2>
          <ul className="list-disc pl-5 space-y-1">
            <li>Airbnb, Vrbo and Booking.com hosts, with 1 to about 25 properties.</li>
            <li>Rental arbitrage operators, whose tax mapping differs from owners&apos;.</li>
            <li>Small vacation-rental managers who want profit per property and a clean package for their CPA.</li>
          </ul>
        </section>

        <section>
          <h2 className="text-xl font-semibold text-gray-900 mb-2">What it does</h2>
          <ul className="list-disc pl-5 space-y-1">
            <li>Reads bills forwarded to a personal email address and receipts you photograph, and files them to the right property.</li>
            <li>Maps each expense to a Schedule E line, for property owners and arbitrage operators.</li>
            <li>Imports bookings from Guesty, Hostaway, OwnerRez, Hospitable and Lodgify, and bank transactions through Plaid.</li>
            <li>Shows profit and loss per property, flags unusual expense spikes and compares costs across properties.</li>
            <li>Answers questions like &ldquo;What did I spend on utilities last quarter?&rdquo; with Ask AI.</li>
          </ul>
        </section>

        <section>
          <h2 className="text-xl font-semibold text-gray-900 mb-2">Pricing</h2>
          <ul className="list-disc pl-5 space-y-1">
            {plans.map((p) => (
              <li key={p.name}>
                <strong>{p.name}:</strong> {p.price === 0 ? "free" : `$${p.price}/month`}, up to {p.properties} properties
                {p.extraPropertyPrice ? `, then $${p.extraPropertyPrice.toFixed(2)}/month per extra property` : ""}.
              </li>
            ))}
          </ul>
        </section>

        <section>
          <h2 className="text-xl font-semibold text-gray-900 mb-2">What it doesn&apos;t do</h2>
          <ul className="list-disc pl-5 space-y-1">
            <li>It isn&apos;t a tax advisor and doesn&apos;t file tax returns. It prepares the numbers for you or your CPA.</li>
            <li>QuickBooks and Xero connections are coming soon, not live yet.</li>
            <li>It&apos;s built for short-term rentals; long-term landlords collecting rent may be better served by tools like Stessa or Baselane.</li>
          </ul>
        </section>

        <section>
          <h2 className="text-xl font-semibold text-gray-900 mb-2">How it compares</h2>
          <ul className="list-disc pl-5 space-y-1">
            {COMPARE.map(([slug, name]) => (
              <li key={slug}><Link href={`/compare/${slug}`} className="underline">HostFi vs {name}</Link></li>
            ))}
          </ul>
        </section>

        <section>
          <h2 className="text-xl font-semibold text-gray-900 mb-2">Links</h2>
          <ul className="list-disc pl-5 space-y-1">
            <li><Link href="/" className="underline">Home</Link></li>
            <li><Link href="/pricing" className="underline">Pricing</Link></li>
            <li><Link href="/blog" className="underline">Blog</Link></li>
            <li><Link href="/security" className="underline">Security</Link></li>
            <li><a href="https://docs.hostfi.ai" className="underline">Documentation</a></li>
          </ul>
        </section>
      </main>
    </div>
  );
}
