import type { Metadata } from "next";
import { ComparePage } from "@/components/marketing/compare-page";

export const metadata: Metadata = {
  title: "HostFi vs Topkey: Best STR Expense Tracker 2026 | HostFi",
  description: "Compare HostFi and Topkey for rental property expense tracking. See why solo hosts and small operators choose HostFi over enterprise-focused Topkey.",
  alternates: { canonical: "https://hostfi.ai/compare/topkey" },
  openGraph: {
    title: "HostFi vs Topkey: Best STR Expense Tracker 2026",
    description: "Compare HostFi and Topkey for rental property expense tracking. See why solo hosts choose HostFi.",
    url: "https://hostfi.ai/compare/topkey",
  },
};

export default function CompareTopkeyPage() {
  return (
    <ComparePage
      name="Topkey"
      slug="topkey"
      jsonLdName="HostFi vs Topkey: STR Expense Tracker Comparison 2026"
      backLink="home"
      intro="Topkey is built for enterprise property management companies. HostFi is built for independent STR operators. Here's why that matters."
      summary={{ competitor: " is enterprise financial infrastructure for large property management companies. Banking, corporate cards, trust accounting, owner disbursements — the full back-office stack. Designed for companies managing $25K+ in properties with dedicated finance teams. No free tier, enterprise pricing.", hostfi: " is built for independent hosts and small operators running 3-50 properties. AI-powered expense tracking, automatic Schedule E mapping, and tools designed for the person doing everything themselves. Free tier for up to 3 properties." }}
      responsiveRows
      chooseVerb="Consider"
      features={[
        { feature: "Free Tier", hostfi: "3 properties", competitor: false },
        { feature: "Pricing", hostfi: "$0-49/mo", competitor: "Enterprise ($$$)" },
        { feature: "Target User", hostfi: "Solo hosts, small operators", competitor: "Large PM companies" },
        { feature: "AI Receipt Scanning", hostfi: true, competitor: false },
        { feature: "AI Bill Parsing", hostfi: true, competitor: false },
        { feature: "Schedule E Auto-Mapping", hostfi: true, competitor: false },
        { feature: "Arbitrage Support", hostfi: true, competitor: false },
        { feature: "Ask AI Assistant", hostfi: true, competitor: false },
        { feature: "Banking & Cards", hostfi: false, competitor: true },
        { feature: "Trust Accounting", hostfi: false, competitor: true },
        { feature: "Owner Disbursements", hostfi: false, competitor: true },
        { feature: "Setup Complexity", hostfi: "5 minutes", competitor: "Weeks/months" },
      ]}
      differences={[
        { title: "Built for Different Scales", description: "Topkey is financial infrastructure for property management companies with CFOs, accountants, and dedicated back-office staff. If you're a solo host or small operator doing your own books, Topkey is overkill — expensive, complex, and designed for problems you don't have." },
        { title: "Actually Affordable", description: "HostFi is free for up to 3 properties, $15/month for Pro, $49/month for Business. Topkey doesn't publish pricing because it's enterprise — expect to pay thousands per month and go through a sales process. Most independent hosts don't need (or want) that." },
        { title: "AI-First Approach", description: "HostFi uses AI to automatically categorize expenses, parse bills from email, and map everything to Schedule E. Topkey focuses on banking infrastructure and financial controls — powerful for enterprises, but not the AI automation solo operators need." },
        { title: "Self-Service vs Enterprise Sales", description: "You can sign up for HostFi and start tracking expenses without a demo. Topkey requires demos, onboarding calls, integration work, and typically weeks to get fully set up. If you just want to track expenses and get ready for taxes, HostFi is the shorter path." },
      ]}
      chooseCompetitor={[
        "Manage 100+ properties for multiple owners",
        "Need trust accounting and owner disbursements",
        "Want corporate cards for your team",
        "Have a dedicated finance department",
        "Can afford enterprise pricing",
      ]}
      chooseHostfi={[
        "Run 1-50 STR properties yourself",
        "Want expense tracking that just works",
        "Need Schedule E automation for taxes",
        "Don't want enterprise complexity",
        "Value AI automation over banking features",
        "Want to start free and upgrade as you grow",
      ]}
      extra={(
        <>
  <div className="bg-amber-50 border border-amber-200 rounded-xl p-6 mb-12">
            <h3 className="font-semibold text-gray-900 mb-2">The Honest Take</h3>
            <p className="text-gray-600 text-sm leading-relaxed">
              Topkey is genuinely excellent software — for enterprise property management companies. If you have a finance team, manage properties for dozens of owners, and need banking/cards/trust accounting, it's a great choice. But if you're reading this comparison, you're probably not that person. For independent STR operators who want AI-powered expense tracking without enterprise complexity, HostFi is the better fit.
            </p>
          </div>
        </>
      )}
    />
  );
}
