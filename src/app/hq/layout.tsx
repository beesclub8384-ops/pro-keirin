import type { Metadata } from "next";

export const metadata: Metadata = { title: "상황실", robots: { index: false, follow: false } };

export default function HqLayout({ children }: { children: React.ReactNode }) {
  return children;
}
