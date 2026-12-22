import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { PwaRegister } from "@/components/pwa-register";
import "./globals.css";

export const metadata: Metadata = {
  title: "Restro OS — Run the whole shift from one pass",
  description:
    "QR ordering, offline POS, kitchen display, billing, inventory and AI for Indian restaurants. One order, every screen.",
  applicationName: "Restro OS",
  manifest: "/manifest.webmanifest",
  icons: {
    icon: [
      { url: "/icon.svg", type: "image/svg+xml" },
      { url: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: "/icon-192.png",
  },
  appleWebApp: { capable: true, statusBarStyle: "default", title: "Restro OS" },
  openGraph: {
    title: "Restro OS — Run the whole shift from one pass",
    description: "Take the order, fire the KOT, close the bill. One restaurant OS for the floor, the kitchen and the owner's desk.",
    type: "website",
  },
};

export const viewport: Viewport = {
  themeColor: "#FFF3E6",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" data-scroll-behavior="smooth" suppressHydrationWarning>
      <body suppressHydrationWarning>
        {children}
        <PwaRegister />
      </body>
    </html>
  );
}
