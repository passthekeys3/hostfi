import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "CPA package — HostFi",
  description: "One ZIP with the Schedule E, depreciation, 1099 and ledger files your accountant needs for a tax year",
};

export default function CpaPackageLayout({ children }: { children: React.ReactNode }) {
  return children;
}
