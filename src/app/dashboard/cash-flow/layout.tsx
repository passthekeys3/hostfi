import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Cash flow — HostFi",
  description: "Money expected in and out over the next 90 days",
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
