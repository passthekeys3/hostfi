import type { Metadata } from "next";
import { ComparePage } from "@/components/marketing/compare-page";

export const metadata: Metadata = {
  title: "HostFi vs Landlord Studio: Best STR Expense Tracker 2026 | HostFi",
  description: "HostFi vs Landlord Studio for Airbnb and Vrbo hosts: free plans, Schedule E, receipt scanning and PMS sync, checked against Landlord Studio's own site in December 2026.",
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
      jsonLdName="HostFi vs Landlord Studio for Airbnb hosts (2026)"
      jsonLdDescription="HostFi vs Landlord Studio: free plans, Schedule E, receipt scanning and PMS sync, checked against Landlord Studio's site on December 21, 2026."
      backLink="home"
      checked="December 21, 2026"
      intro="Short answer: both have a free plan for 3 units and both map expenses to Schedule E. Landlord Studio has the stronger mobile app and landlord tools like rent collection. HostFi adds what short-term rentals need: PMS sync, bills read from email, and mapping for rental arbitrage."
      summary={{ competitor: " is a mobile-first landlord app. Its free Go plan covers 3 units with receipt scanning and mileage. Pro is $12/mo billed yearly for 3 units, then $1 per extra unit, and adds bank feeds, Schedule E and AI category suggestions (in beta). It records Airbnb and Vrbo payouts per property but doesn't sync bookings.", hostfi: " is built for short-term rentals: it syncs with Guesty, Hostaway, OwnerRez, Hospitable and Lodgify, reads bills you forward by email, maps expenses for owners or arbitrage operators, and flags unusual charges. Free for 3 properties; Pro is $15/mo ($12 billed yearly) for 10." }}
      responsiveRows
      features={[
        { feature: "Receipt scanning", hostfi: true, competitor: true },
        { feature: "AI category suggestions", hostfi: true, competitor: "Pro (beta)" },
        { feature: "Bills read from forwarded email", hostfi: true, competitor: "Not listed" },
        { feature: "Schedule E report", hostfi: true, competitor: "Pro and Pro Plus" },
        { feature: "Owner vs arbitrage line mapping", hostfi: true, competitor: "Not listed" },
        { feature: "STR PMS sync", hostfi: "Guesty, Hostaway, OwnerRez, Hospitable, Lodgify", competitor: "No booking sync" },
        { feature: "Rent collection and screening", hostfi: false, competitor: true },
        { feature: "Per-property P&L", hostfi: true, competitor: true },
        { feature: "Native mobile app", hostfi: false, competitor: true },
        { feature: "Free plan", hostfi: "3 properties", competitor: "3 units" },
        { feature: "Paid plans", hostfi: "$15 and $49/mo", competitor: "$12 and $28/mo (yearly)" },
      ]}
      differences={[
        { title: "Where Landlord Studio wins", description: "A polished iOS and Android app with receipt scanning and mileage on the free plan, plus rent collection, listings, screening and a Xero integration." },
        { title: "Short-term rental data", description: "Landlord Studio says it handles the money side and doesn't sync bookings or calendars. HostFi pulls reservations and payouts from your PMS, so income per property comes in without typing." },
        { title: "Bills by email", description: "Forward a utility or cleaning bill to HostFi and it's read, categorized and assigned to the right property. We didn't find email bill reading on Landlord Studio's site." },
        { title: "Rental arbitrage", description: "Both map expenses to Schedule E. HostFi also handles leasing a property and subletting it, where rent you pay goes to Line 19 (Other)." },
      ]}
      chooseCompetitor={[
        "Mostly have long-term tenants",
        "Want a native mobile app today",
        "Need rent collection, listings and screening",
        "Use Xero",
      ]}
      chooseHostfi={[
        "Run Airbnb, Vrbo or other short-term rentals",
        "Use Guesty, Hostaway, OwnerRez, Hospitable or Lodgify",
        "Want bills read from forwarded emails",
        "Do rental arbitrage",
      ]}
      faq={[
        { q: "Is Landlord Studio good for Airbnb hosts?", a: "It records Airbnb and Vrbo payouts per property, but it doesn't sync bookings or calendars. HostFi syncs with STR property management systems." },
        { q: "Does Landlord Studio have a free plan?", a: "Yes. Its Go plan is free for 3 units. The 14-day trial is for the paid Pro plan, which is $12/mo billed yearly for 3 units." },
        { q: "Does Landlord Studio do Schedule E?", a: "Yes, on its Pro and Pro Plus plans; it says every expense is mapped to Schedule E." },
      ]}
    />
  );
}
