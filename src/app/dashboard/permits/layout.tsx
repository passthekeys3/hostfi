import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Permits — HostFi",
  description: "Track city and county permit, license and registration numbers with renewal reminders",
};

export default function PermitsLayout({ children }: { children: React.ReactNode }) {
  return children;
}
