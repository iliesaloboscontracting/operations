import type { Metadata } from "next";

// VSL-009 (Ilies approved 16 Dec 2026): the client's signing page is never indexed or followed (the header says the same -
// next.config.js). The address holds the link's secret.
export const metadata: Metadata = { robots: { index: false, follow: false, nocache: true }, referrer: "no-referrer" };

export default function VSignLayout({ children }: { children: React.ReactNode }) {
  return children;
}
