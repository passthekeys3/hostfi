import type { Metadata } from "next";
import { ComparePage } from "@/components/marketing/compare-page";

export const metadata: Metadata = {
  title: "HostFi vs Baselane: Best STR Expense Tracker 2026 | HostFi",
  description: "Compare HostFi and Baselane for rental property expense tracking. Baselane bundles banking with bookkeeping for landlords. HostFi is built for short-term rental operators with AI expense automation.",
  alternates: { canonical: "https://hostfi.ai/compare/baselane" },
  openGraph: {
    title: "HostFi vs Baselane: Best STR Expense Tracker 2026",
    description: "Compare HostFi and Baselane for rental property management. See which is better for STR operators.",
    url: "https://hostfi.ai/compare/baselane",
  },
};

export default function CompareBaselanePage() {
  return (
    <ComparePage
      name="Baselane"
      slug="baselane"
      jsonLdName="HostFi vs Baselane: Best STR Expense Tracker 2026"
      backLink="all"
      intro="Baselane bundles banking, bookkeeping, and rent collection for landlords. HostFi focuses on AI-powered expense management for short-term rental operators. Different tools for different businesses."
      summary={{ competitor: " is a banking-first platform for landlords. It offers integrated checking accounts, debit cards, rent collection, and bookkeeping. It works well if you want your banking and property management in one place with long-term tenants paying monthly rent.", hostfi: " is expense-management-first for STR operators. It uses AI to parse bills and receipts, auto-maps everything to IRS Schedule E, connects to your PMS (Guesty, Hostaway, Hospitable), and catches expense anomalies. It doesn't try to be your bank -- it focuses on being the best at tracking and categorizing your rental expenses." }}
      features={[
        { feature: "AI Receipt Scanning", hostfi: true, competitor: false },
        { feature: "AI Bill Parsing (Email)", hostfi: true, competitor: false },
        { feature: "Schedule E Auto-Mapping", hostfi: true, competitor: "Basic" },
        { feature: "Owner vs Arbitrage Support", hostfi: true, competitor: false },
        { feature: "PMS Integrations", hostfi: "6 platforms", competitor: false },
        { feature: "Anomaly Detection", hostfi: true, competitor: false },
        { feature: "Ask AI Assistant", hostfi: true, competitor: false },
        { feature: "Integrated Banking", hostfi: false, competitor: true },
        { feature: "Rent Collection", hostfi: false, competitor: true },
        { feature: "Debit Cards", hostfi: false, competitor: true },
        { feature: "Bank Sync (Plaid)", hostfi: true, competitor: "Native banking" },
        { feature: "Per-Property P&L", hostfi: true, competitor: true },
        { feature: "Price", hostfi: "Free-$49/mo", competitor: "Free" },
        { feature: "Built For", hostfi: "Short-Term Rentals", competitor: "Long-Term Rentals" },
      ]}
      differences={[
        { title: "Banking vs Expense Management", description: "Baselane wants to be your bank. HostFi wants to be your expense brain. Baselane offers checking accounts, debit cards, and wire transfers. HostFi uses AI to parse your bills, scan your receipts, and auto-categorize everything. Different philosophies -- Baselane centralizes money flow, HostFi automates expense intelligence." },
        { title: "STR Complexity", description: "Baselane's bookkeeping works great for one tenant paying $2,000/month. But STR operators deal with 20+ guests per month, cleaning fees after every stay, platform commissions, seasonal pricing swings, and supply restocking. HostFi is built for that transaction volume and complexity." },
        { title: "Tax Prep", description: "Baselane offers basic categorization. HostFi maps every expense to the exact IRS Schedule E line item, with separate mappings for property owners and arbitrage operators. At tax time, you get an export that's ready for your CPA." },
        { title: "PMS Integration", description: "Baselane doesn't connect to property management systems. HostFi integrates with Guesty, Hostaway, OwnerRez, Hospitable, and Lodgify to sync properties, reservations, and revenue automatically." },
      ]}
      chooseCompetitor={[
        "Want banking and bookkeeping in one platform",
        "Have long-term rental tenants paying monthly",
        "Need rent collection and payment tracking",
        "Want a free integrated debit card",
        "Don't need AI-powered expense categorization",
      ]}
      chooseHostfi={[
        "Run Airbnb, VRBO, or other STR properties",
        "Want AI to handle receipt and bill processing",
        "Need expenses auto-mapped to Schedule E",
        "Use a PMS like Guesty, Hostaway, or Hospitable",
        "Want anomaly detection and smart expense alerts",
        "Do rental arbitrage",
      ]}
    />
  );
}
