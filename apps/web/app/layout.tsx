import type { Metadata } from "next";
import type { ReactNode } from "react";
import { AnalyticsScripts } from "@/lib/analytics/AnalyticsScripts";
import "./globals.css";
import "./categories.css";

export const metadata: Metadata = {
  title: "ClipAlchemy",
  description: "Turn any video into a recipe, a how-to, or your own custom analysis.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        {children}
        <AnalyticsScripts />
      </body>
    </html>
  );
}
