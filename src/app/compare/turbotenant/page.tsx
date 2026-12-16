import type { Metadata } from "next";
import { ComparePage } from "@/components/marketing/compare-page";

export const metadata: Metadata = {
  title: "HostFi vs TurboTenant: STR Expense Tracker vs Tenant Management 2026 | HostFi",
  description: "Compare HostFi and TurboTenant for rental property management. TurboTenant handles tenant screening and rent collection. HostFi handles AI expense tracking for STR operators.",
  alternates: { canonical: "https://hostfi.ai/compare/turbotenant" },
  openGraph: {
    title: "HostFi vs TurboTenant: STR Expense Tracker vs Tenant Management 2026",
    description: "Tenant management vs STR expense automation. See which tool fits your rental business.",
    url: "https://hostfi.ai/compare/turbotenant",
  },
};

export default function CompareTurboTenantPage() {
  return (
    <ComparePage
      name="TurboTenant"
      slug="turbotenant"
      jsonLdName="HostFi vs TurboTenant: STR Expense Tracker vs Tenant Management 2026"
      backLink="all"
      intro="These tools solve completely different problems. TurboTenant helps landlords find and manage tenants. HostFi helps STR operators track and optimize expenses. Here's the breakdown."
      summary={{ competitor: " is a tenant management platform for long-term landlords. It handles rental listings, tenant screening, lease signing, rent collection, and basic accounting. Free for landlords (tenants pay screening fees). Great if you have traditional tenants on 12-month leases.", hostfi: " is AI-powered expense management for short-term rental operators. It doesn't do tenant screening (STR hosts don't have tenants in the traditional sense). Instead, it uses AI to parse bills, scan receipts, auto-categorize expenses for Schedule E, detect spending anomalies, and integrate with PMS platforms like Guesty, Hostaway, and Hospitable." }}
      features={[
        { feature: "AI Receipt Scanning", hostfi: true, competitor: false },
        { feature: "AI Bill Parsing (Email)", hostfi: true, competitor: false },
        { feature: "Schedule E Auto-Mapping", hostfi: true, competitor: false },
        { feature: "PMS Integrations", hostfi: "6 platforms", competitor: false },
        { feature: "Anomaly Detection", hostfi: true, competitor: false },
        { feature: "Ask AI Assistant", hostfi: true, competitor: false },
        { feature: "Tenant Screening", hostfi: false, competitor: true },
        { feature: "Rental Listings", hostfi: false, competitor: true },
        { feature: "Lease Signing", hostfi: false, competitor: true },
        { feature: "Rent Collection", hostfi: false, competitor: true },
        { feature: "Expense Tracking", hostfi: "AI-powered", competitor: "Basic" },
        { feature: "Per-Property P&L", hostfi: true, competitor: "Basic" },
        { feature: "Price", hostfi: "Free-$49/mo", competitor: "Free-$12.42/mo" },
        { feature: "Built For", hostfi: "Short-Term Rentals", competitor: "Long-Term Rentals" },
      ]}
      differences={[
        { title: "Different Problems Entirely", description: "TurboTenant's core is finding tenants: listing properties, screening applicants, signing leases, collecting monthly rent. HostFi's core is tracking expenses: parsing bills with AI, scanning receipts, mapping to tax forms, catching anomalies. If you run STRs, you don't have tenants to screen -- you have expenses to manage." },
        { title: "Expense Tracking Depth", description: "TurboTenant added basic expense tracking as an add-on feature. It works for logging a few monthly expenses. HostFi is expense tracking as the core product -- AI bill parsing, receipt OCR, automated categorization, anomaly detection, cross-property benchmarking, and natural language queries about your spending." },
        { title: "Tax Preparation", description: "TurboTenant doesn't map expenses to IRS Schedule E. HostFi auto-maps every expense to the correct line item, supports both property owner and arbitrage operator mappings, and generates tax-ready exports." },
        { title: "Can You Use Both?", description: "If you have both LTR and STR properties, you could use TurboTenant for your long-term tenants and HostFi for your short-term rental expenses. They solve different problems and don't overlap much." },
      ]}
      chooseCompetitor={[
        "Need to find and screen tenants",
        "Have long-term rental properties",
        "Want lease signing and rent collection",
        "Only need basic expense logging",
        "Don't do short-term rentals",
      ]}
      chooseHostfi={[
        "Run Airbnb, VRBO, or other STR properties",
        "Want AI-powered expense automation",
        "Need Schedule E tax prep",
        "Use a PMS like Guesty, Hostaway, or Hospitable",
        "Want anomaly detection and smart alerts",
        "Do rental arbitrage",
      ]}
    />
  );
}
