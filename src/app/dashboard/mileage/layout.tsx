import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Mileage log — HostFi",
  description: "Log trips to your rental properties and deduct them at the IRS standard mileage rate on Schedule E line 6",
};

export default function MileageLayout({ children }: { children: React.ReactNode }) {
  return children;
}
