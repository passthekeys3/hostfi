import type { Metadata } from "next";
import { ComparePage } from "@/components/marketing/compare-page";

export const metadata: Metadata = {
  title: "HostFi vs AppFolio — Best Alternative for Airbnb Hosts | HostFi",
  description: "Compare HostFi and AppFolio for rental property expense tracking. AppFolio targets 50+ unit long-term PMs. HostFi is built for Airbnb hosts with AI bill parsing, Schedule E tax prep, and STR integrations.",
  alternates: { canonical: "https://hostfi.ai/compare/appfolio" },
  openGraph: {
    title: "HostFi vs AppFolio — Best Alternative for Airbnb Hosts",
    description: "Compare HostFi and AppFolio for rental property expense tracking. See why STR hosts choose HostFi.",
    url: "https://hostfi.ai/compare/appfolio",
  },
};

export default function CompareAppfolioPage() {
  return (
    <ComparePage
      name="AppFolio"
      slug="appfolio"
      jsonLdName="HostFi vs AppFolio: Best for STR Expense Tracking 2026"
      backLink="home"
      intro="AppFolio is an enterprise property management platform built for traditional long-term rental managers. HostFi is built for short-term rental operators. Here's why they serve completely different markets."
      summary={{ competitor: " is enterprise property management software for large-scale long-term rental operators — think apartment complexes, commercial buildings, and property management companies with 50+ units. It starts around $400-500/month minimum, includes full accounting, leasing, tenant screening, and maintenance workflows. It has zero Airbnb or short-term rental integrations.", hostfi: " is built specifically for Airbnb hosts and short-term rental operators with 1-50 properties. It focuses on AI-powered expense tracking, receipt scanning, and Schedule E tax prep — not leasing or tenant management. It integrates with OwnerRez, Guesty, and Hostaway. Free for up to 3 properties, $15-49/month beyond that." }}
      alwaysShowHeader
      features={[
        { feature: "AI Receipt Scanning", hostfi: true, competitor: false },
        { feature: "AI Bill Parsing (Email)", hostfi: true, competitor: false },
        { feature: "Schedule E Auto-Mapping", hostfi: true, competitor: false },
        { feature: "Airbnb/VRBO Integration", hostfi: true, competitor: false },
        { feature: "STR PMS Integrations", hostfi: "Guesty, Hostaway, OwnerRez", competitor: "None" },
        { feature: "Anomaly Detection", hostfi: true, competitor: false },
        { feature: "Ask AI Assistant", hostfi: true, competitor: "Coming Soon" },
        { feature: "Per-Property P&L", hostfi: true, competitor: true },
        { feature: "Full GL Accounting", hostfi: false, competitor: true },
        { feature: "Tenant Screening", hostfi: false, competitor: true },
        { feature: "Lease Management", hostfi: false, competitor: true },
        { feature: "Maintenance Workflows", hostfi: false, competitor: true },
        { feature: "Minimum Units", hostfi: "No minimum", competitor: "50 units" },
        { feature: "Pricing", hostfi: "Free – $49/mo", competitor: "$400+/mo" },
        { feature: "Self-Serve Signup", hostfi: true, competitor: "Sales demo required" },
        { feature: "Built For", hostfi: "Short-Term Rentals", competitor: "Long-Term Rentals" },
      ]}
      differences={[
        { title: "Different Markets, Different Problems", description: "AppFolio solves the problems of traditional property managers: leasing apartments, screening tenants, handling maintenance requests, collecting monthly rent. HostFi solves problems specific to Airbnb operators: tracking high-volume expenses across multiple properties, parsing cleaning invoices, catching utility anomalies between guests, and preparing for Schedule E tax filing. They're simply different products for different customers." },
        { title: "No STR Integrations in AppFolio", description: "AppFolio has zero integrations with short-term rental platforms. No Airbnb. No VRBO. No OwnerRez, Guesty, or Hostaway. If you run STRs, you can't sync your bookings or automate revenue tracking. HostFi was built from day one for STR operators, with deep PMS integrations that pull in reservations, guest fees, and platform payouts automatically." },
        { title: "AI-Powered Expense Processing vs Enterprise Workflows", description: "AppFolio's AI focuses on workflow automation for large teams — routing maintenance requests, automating lease renewals, etc. HostFi's AI is laser-focused on expense management: scanning receipts, parsing forwarded bills, auto-categorizing transactions, and mapping everything to the correct IRS Schedule E line item. Different AI for different problems." },
        { title: "Pricing: 10x–30x More Expensive", description: "AppFolio requires a 50-unit minimum and costs roughly $400-1000+/month depending on features. For a small STR operator with 5 properties, that's absurd — you'd be paying for tenant screening, lease management, and enterprise support you don't need. HostFi is free for up to 3 properties, $15/month for Pro, and $49/month for Business. No minimums, no sales calls." },
      ]}
      chooseCompetitor={[
        "Manage 50+ long-term rental units",
        "Need tenant screening and lease management",
        "Run a property management company",
        "Require full double-entry GL accounting",
        "Have budget for $400+/month software",
        "Don't operate any short-term rentals",
      ]}
      chooseHostfi={[
        "Run Airbnb, VRBO, or other STR properties",
        "Have 1-50 properties (no minimum)",
        "Want AI to handle receipt and bill processing",
        "Need expenses auto-mapped to Schedule E",
        "Use a PMS like Guesty, Hostaway, or OwnerRez",
        "Want to get started today without a sales demo",
      ]}
      extra={(
        <>
  <div className="mb-12">
            <h2 className="text-xl font-bold text-gray-900 mb-6">Where AppFolio Wins</h2>
            <div className="bg-gray-50 rounded-xl p-6">
              <p className="text-gray-600 text-sm leading-relaxed mb-4">
                To be fair, AppFolio is excellent at what it does. If you're a traditional property manager with a large portfolio of long-term rentals, AppFolio offers:
              </p>
              <ul className="space-y-2 text-gray-600 text-sm">
                <li>• <strong>20+ years in market</strong> — trusted by thousands of property management companies</li>
                <li>• <strong>Full-featured accounting</strong> — double-entry GL, financial statements, trust accounting</li>
                <li>• <strong>End-to-end leasing</strong> — listing syndication, applications, tenant screening, lease signing</li>
                <li>• <strong>Maintenance management</strong> — work order tracking, vendor coordination, inspections</li>
                <li>• <strong>Enterprise support</strong> — dedicated CSMs, phone support, onboarding assistance</li>
                <li>• <strong>Public company stability</strong> — NASDAQ listed, ~$800M revenue, not going anywhere</li>
              </ul>
            </div>
          </div>
        </>
      )}
    />
  );
}
