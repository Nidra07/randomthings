import type { Metadata } from "next";
import type { ReactNode } from "react";
import { PlatformShell } from "@/components/platform/platform-shell";

export const metadata: Metadata = {
  title: "Platform console — Restro OS",
  description: "Tenant, revenue and plan overview for the Restro OS platform team.",
};

export default function PlatformLayout({ children }: { children: ReactNode }) {
  return <PlatformShell>{children}</PlatformShell>;
}
