import type { Metadata } from "next";
import { PlatformShell } from "@/components/platform/platform-shell";
import AnnouncementsPage from "../platform/announcements/page";

export const metadata: Metadata = {
  title: "Announcements — Restro OS",
  description: "Product news, maintenance windows and policy updates for restaurant teams.",
};

export default function Page() {
  return (
    <PlatformShell>
      <AnnouncementsPage />
    </PlatformShell>
  );
}
