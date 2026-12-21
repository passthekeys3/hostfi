import type { Metadata } from "next";
import { ComparePage } from "@/components/marketing/compare-page";

export const metadata: Metadata = {
  title: "HostFi vs Topkey: Best STR Expense Tracker 2026 | HostFi",
  description: "HostFi vs Topkey: finance software for short-term rental managers vs bookkeeping for independent hosts. Checked against Topkey's own site in December 2026.",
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
      jsonLdName="HostFi vs Topkey for short-term rental finances (2026)"
      jsonLdDescription="HostFi vs Topkey: finance software for vacation rental managers vs bookkeeping for independent hosts. Checked against Topkey's site on December 21, 2026."
      backLink="home"
      checked="December 21, 2026"
      intro="Short answer: Topkey is finance software for vacation and short-term rental managers who run properties for owners: banking, cards, trust accounting and owner payouts, sold by demo. HostFi is self-serve bookkeeping and Schedule E prep for hosts doing their own books, free for 3 properties."
      summary={{ competitor: " calls itself an AI-powered financial operating system for property managers and says it helps vacation and short-term rental managers automate finances. It offers bank accounts, corporate and virtual cards, daily trust accounting, owner statements and payouts, AI receipt and invoice capture, and anomaly flags. It connects to Guesty, Hostaway, OwnerRez, Hospitable, Streamline, Track and others. No published pricing; you book a demo.", hostfi: " is for hosts and small operators who keep their own books: it syncs with Guesty, Hostaway, OwnerRez, Hospitable and Lodgify, reads bills and receipts, maps expenses to Schedule E for owners or arbitrage operators, and answers questions about your numbers. Free for 3 properties, $15/mo for 10, sign up yourself." }}
      responsiveRows
      chooseVerb="Consider"
      features={[
        { feature: "Free plan", hostfi: "3 properties", competitor: false },
        { feature: "Pricing", hostfi: "Free, $15, $49/mo", competitor: "Not published (demo)" },
        { feature: "Built for", hostfi: "Hosts doing their own books", competitor: "STR and vacation rental managers" },
        { feature: "AI receipt capture", hostfi: true, competitor: true },
        { feature: "AI bill or invoice capture", hostfi: true, competitor: true },
        { feature: "Unusual-charge alerts", hostfi: true, competitor: true },
        { feature: "STR PMS sync", hostfi: "Guesty, Hostaway, OwnerRez, Hospitable, Lodgify", competitor: "Guesty, Hostaway, OwnerRez, Hospitable and more" },
        { feature: "Schedule E report", hostfi: true, competitor: "Not listed" },
        { feature: "Owner vs arbitrage line mapping", hostfi: true, competitor: "Not listed" },
        { feature: "Banking and cards", hostfi: false, competitor: true },
        { feature: "Trust accounting", hostfi: false, competitor: true },
        { feature: "Owner statements and payouts", hostfi: false, competitor: true },
        { feature: "Self-serve signup", hostfi: true, competitor: "Demo first" },
      ]}
      differences={[
        { title: "Where Topkey wins", description: "If you manage short-term rentals for owners, Topkey covers the finance back office: trust accounting, matching Airbnb payouts to bank deposits, owner statements and payouts, team cards with receipt chasing by text, and approvals." },
        { title: "Who it's for", description: "Topkey is aimed at property management companies, from around a hundred units up. HostFi is aimed at a host or small operator who files a Schedule E and wants their books ready for their CPA." },
        { title: "Tax prep", description: "HostFi maps every expense to Schedule E lines and handles rental arbitrage, where rent you pay goes to Line 19 (Other). We didn't find Schedule E reporting on Topkey's site, which is built around managers' trust and owner accounting." },
        { title: "Getting started", description: "Topkey doesn't publish prices and starts with a demo. HostFi is free for up to 3 properties and you can sign up yourself." },
      ]}
      chooseCompetitor={[
        "Manage short-term rentals for other owners",
        "Need trust accounting and owner payouts",
        "Want bank accounts and cards for your team",
        "Want payout-to-deposit reconciliation across a large portfolio",
      ]}
      chooseHostfi={[
        "Own or arbitrage your own rentals and file Schedule E",
        "Want to start free and sign up yourself",
        "Do rental arbitrage",
        "Want to ask questions about your numbers in plain English",
      ]}
      faq={[
        { q: "Is Topkey only for property managers?", a: "Topkey's site describes it as finance software for vacation and short-term rental managers, with trust accounting and owner payouts. A host managing only their own homes may not need those parts." },
        { q: "How much does Topkey cost?", a: "Topkey doesn't publish pricing; its site offers a demo and a savings calculator. HostFi is free for 3 properties and $15/mo for up to 10." },
        { q: "Does Topkey integrate with Guesty and Hostaway?", a: "Yes. Topkey lists Guesty, Hostaway, OwnerRez, Hospitable, Streamline, Track and others. HostFi syncs with Guesty, Hostaway, OwnerRez, Hospitable and Lodgify." },
      ]}
    />
  );
}
