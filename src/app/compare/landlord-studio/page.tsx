import type { Metadata } from "next";
import { ComparePage } from "@/components/marketing/compare-page";

export const metadata: Metadata = {
  title: "HostFi vs Landlord Studio: Best STR Expense Tracker 2026 | HostFi",
  description: "Compare HostFi and Landlord Studio for rental property expense tracking. See why STR hosts choose HostFi's AI categorization and Schedule E auto-mapping over basic receipt scanning.",
  alternates: { canonical: "https://hostfi.ai/compare/landlord-studio" },
  openGraph: {
    title: "HostFi vs Landlord Studio: Best STR Expense Tracker 2026",
    description: "Compare HostFi and Landlord Studio for rental property expense tracking. See why STR hosts choose HostFi.",
    url: "https://hostfi.ai/compare/landlord-studio",
  },
};

export default function CompareLandlordStudioPage() {
  return (
    <ComparePage
      name="Landlord Studio"
      slug="landlord-studio"
      jsonLdName="HostFi vs Landlord Studio: Best STR Expense Tracker 2026"
      backLink="home"
      intro="Landlord Studio is a solid mobile-first tool for traditional landlords. HostFi is built for the higher complexity of short-term rentals. Here's how they compare."
      summary={{ competitor: " ($12/month) is a mobile-first app for landlords. Good receipt scanning, basic expense tracking, and simple reports. Targets traditional landlords with long-term tenants. Limited STR features, no AI categorization, no Schedule E auto-mapping.", hostfi: " (free for 3 properties) is built specifically for STR operators. AI-powered categorization, automatic Schedule E line mapping, email bill parsing, anomaly detection, and integrations with property management systems. More features at a lower cost." }}
      responsiveRows
      features={[
        { feature: "AI Receipt Scanning", hostfi: true, competitor: "Basic OCR" },
        { feature: "AI Expense Categorization", hostfi: true, competitor: false },
        { feature: "Email Bill Parsing", hostfi: true, competitor: false },
        { feature: "Schedule E Auto-Mapping", hostfi: true, competitor: false },
        { feature: "Owner vs Arbitrage Support", hostfi: true, competitor: false },
        { feature: "PMS Integrations", hostfi: "Guesty, Hostaway, OwnerRez", competitor: false },
        { feature: "Anomaly Detection", hostfi: true, competitor: false },
        { feature: "Ask AI Assistant", hostfi: true, competitor: false },
        { feature: "Basic Receipt Scanning", hostfi: true, competitor: true },
        { feature: "Per-Property P&L", hostfi: true, competitor: true },
        { feature: "Mobile App", hostfi: "Coming Q2", competitor: true },
        { feature: "Free Tier", hostfi: "3 properties", competitor: "14-day trial" },
        { feature: "Paid Pricing", hostfi: "$15-49/mo", competitor: "$12/mo" },
      ]}
      differences={[
        { title: "AI vs Basic Scanning", description: "Landlord Studio has receipt scanning, but it's basic OCR — it reads the text but doesn't understand it. HostFi's AI actually categorizes expenses, assigns them to properties, and maps them to Schedule E lines automatically. The difference is minutes vs. seconds per expense." },
        { title: "Schedule E Automation", description: "This is the big one. HostFi auto-maps every expense to the correct IRS Schedule E line item. Cleaning → Line 7. Utilities → Line 17. Platform fees → Line 19. At tax time, export and hand to your CPA. Landlord Studio uses generic categories that require manual reorganization for taxes." },
        { title: "Email Bill Parsing", description: "Forward your utility bills to HostFi, and they're automatically extracted, categorized, and assigned. Landlord Studio doesn't have this — you'll need to manually enter bill amounts or scan paper copies." },
        { title: "STR-Specific Features", description: "HostFi integrates with property management systems (Guesty, Hostaway, OwnerRez), detects anomalies in your expenses, and handles the owner vs. arbitrage distinction for taxes. Landlord Studio is built for traditional landlords with long-term leases — it doesn't understand STR complexity." },
        { title: "Better Free Tier", description: "HostFi is completely free for up to 3 properties with all features. Landlord Studio only offers a 14-day trial, then it's $12/month. If you have 1-3 properties, HostFi costs nothing." },
      ]}
      chooseCompetitor={[
        "Only have long-term rental properties",
        "Want a mobile-first experience today",
        "Don't need AI categorization",
        "Are comfortable with manual tax prep",
        "Don't use a PMS",
      ]}
      chooseHostfi={[
        "Run Airbnb, VRBO, or other STR properties",
        "Want AI to categorize and map expenses",
        "Need automatic Schedule E preparation",
        "Do rental arbitrage (not just ownership)",
        "Use Guesty, Hostaway, or OwnerRez",
        "Want a real free tier, not just a trial",
      ]}
      extra={(
        <>
  <div className="bg-gray-50 rounded-xl p-6 mb-12">
            <h3 className="font-semibold text-gray-900 mb-4">Price Breakdown</h3>
            <div className="grid md:grid-cols-2 gap-6 text-sm">
              <div>
                <p className="font-medium text-gray-900 mb-2">HostFi</p>
                <ul className="space-y-1 text-gray-600">
                  <li>• Free: 3 properties, all features</li>
                  <li>• Pro ($15/mo): 10 properties</li>
                  <li>• Business ($49/mo): Unlimited</li>
                </ul>
              </div>
              <div>
                <p className="font-medium text-gray-900 mb-2">Landlord Studio</p>
                <ul className="space-y-1 text-gray-600">
                  <li>• 14-day free trial only</li>
                  <li>• $12/month after trial</li>
                  <li>• Limited features vs HostFi</li>
                </ul>
              </div>
            </div>
          </div>
        </>
      )}
    />
  );
}
