import type { Metadata } from "next";
import { ComparePage } from "@/components/marketing/compare-page";

export const metadata: Metadata = {
  title: "HostFi vs TurboTenant: STR Expense Tracker vs Tenant Management 2026 | HostFi",
  description: "HostFi vs TurboTenant for Airbnb hosts: landlord software with Schedule E accounting vs short-term rental bookkeeping. Checked against TurboTenant's own site in December 2026.",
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
      jsonLdName="HostFi vs TurboTenant for Airbnb hosts (2026)"
      jsonLdDescription="HostFi vs TurboTenant: landlord software with accounting vs short-term rental bookkeeping. Prices and Schedule E checked against TurboTenant's site on December 21, 2026."
      backLink="all"
      checked="December 21, 2026"
      intro="Short answer: TurboTenant is landlord software for finding and managing long-term tenants, with a full accounting add-on that does Schedule E. HostFi is bookkeeping for short-term rentals, with PMS sync, bills read from email and rental arbitrage mapping. Hosts with both kinds of rental can use both."
      summary={{ competitor: " handles listings, tenant screening, leases and rent collection on a free plan. Paid plans start at $12.42/mo (Essentials) and $16.58/mo (Pro), rising with units, plus a custom Business plan. Its accounting has bank feeds, rules that sort transactions, P&L by unit or property, balance sheet, cash flow and Schedule E reports, and it says it supports short-term rental accounting.", hostfi: " is built for short-term rentals: it syncs with Guesty, Hostaway, OwnerRez, Hospitable and Lodgify, scans receipts, reads bills you forward by email, maps expenses for owners or arbitrage operators, and flags unusual charges. Free for 3 properties; Pro is $15/mo." }}
      features={[
        { feature: "Receipt scanning (reads the receipt)", hostfi: true, competitor: "Upload only" },
        { feature: "Bills read from forwarded email", hostfi: true, competitor: "Not listed" },
        { feature: "Automatic categorization", hostfi: "AI", competitor: "Rules" },
        { feature: "Schedule E report", hostfi: true, competitor: true },
        { feature: "Owner vs arbitrage line mapping", hostfi: true, competitor: "Not listed" },
        { feature: "STR PMS sync", hostfi: "Guesty, Hostaway, OwnerRez, Hospitable, Lodgify", competitor: false },
        { feature: "Tenant screening and listings", hostfi: false, competitor: true },
        { feature: "Lease signing and rent collection", hostfi: false, competitor: true },
        { feature: "Per-property P&L", hostfi: true, competitor: true },
        { feature: "Balance sheet and cash flow", hostfi: false, competitor: true },
        { feature: "Price", hostfi: "Free, $15, $49/mo", competitor: "Free, from $12.42 and $16.58/mo" },
      ]}
      differences={[
        { title: "Where TurboTenant wins", description: "Free tools for finding and managing tenants (listings, screening, leases, rent collection), plus fuller accounting reports than a bookkeeping app: balance sheet, cash flow, Form 8825 and a tax packet." },
        { title: "Short-term rental data", description: "We found no STR PMS integrations on TurboTenant's site. HostFi pulls reservations and payouts from your PMS and reads bills you forward by email, so less is entered by hand." },
        { title: "Rental arbitrage", description: "Both produce Schedule E reports. HostFi also handles leasing a property and subletting it, where rent you pay goes to Line 19 (Other)." },
        { title: "Using both", description: "If you have long-term tenants and short-term rentals, TurboTenant can run the tenant side and HostFi the short-term rental books." },
      ]}
      chooseCompetitor={[
        "Need to find and screen tenants",
        "Want lease signing and rent collection",
        "Mostly have long-term rentals",
        "Want balance sheet and cash flow reports",
      ]}
      chooseHostfi={[
        "Run Airbnb, Vrbo or other short-term rentals",
        "Use Guesty, Hostaway, OwnerRez, Hospitable or Lodgify",
        "Want receipts and emailed bills read for you",
        "Do rental arbitrage",
      ]}
      faq={[
        { q: "Can I use TurboTenant for an Airbnb?", a: "TurboTenant's accounting says it supports short-term rental properties, but we found no STR PMS integrations on its site. HostFi syncs bookings and payouts from Guesty, Hostaway, OwnerRez, Hospitable and Lodgify." },
        { q: "Does TurboTenant do Schedule E?", a: "Yes. Its accounting aligns expenses to Schedule E categories and makes Schedule E reports." },
        { q: "How much does TurboTenant cost?", a: "There's a free plan; Essentials starts at $12.42/mo and Pro at $16.58/mo as of December 2026, rising with units." },
      ]}
    />
  );
}
