import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "Plotline — product planning SaaS landing page",
  description: "A landing page for a product-planning tool where requests, roadmaps and releases live in one workspace. The hero holds a working app in a browser frame on a painted sky: a timeline where dragging one bar moves every linked project after it, a board, a task list you can tick off, and a weekly update that types itself, with teammates' cursors drifting across. Then come a logo wall, how it works in four live demos (a request inbox you can filter and upvote, a Now / Next / Later board, tracking with a blocker to escalate, and release notes you publish), stats that count up, the new weekly-update feature, customer stories whose drawings play on hover, a quote, pricing with a team-size slider, a FAQ, a changelog and a closing call to action. Plotline and every company, person and figure are invented sample content.",
};

export const viewport: Viewport = {
  colorScheme: "light",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="antialiased">{children}</body>
    </html>
  );
}
