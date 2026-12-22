import type { Metadata } from "next";
import Link from "next/link";
import { Logo } from "@/components/ui";

export const metadata: Metadata = {
  title: "You are offline — Restro OS",
  description: "Restro OS needs a connection for live screens. Queued orders sync when you are back online.",
};

export default function OfflinePage() {
  return (
    <main className="auth-page" style={{ placeItems: "center" }}>
      <div className="auth-card" style={{ maxWidth: 460, textAlign: "center" }}>
        <Logo />
        <h1 className="auth-title" style={{ marginTop: 18 }}>
          You&rsquo;re offline.
        </h1>
        <p className="auth-sub">
          Live floor, kitchen and billing screens need a connection. Orders already queued on this device stay saved and sync when the
          network returns.
        </p>
        <div className="hero-actions" style={{ justifyContent: "center", marginTop: 16 }}>
          <a href="/app" className="btn btn-primary">
            <span>Retry</span>
          </a>
          <Link href="/" className="btn btn-outline">
            <span>Home</span>
          </Link>
        </div>
      </div>
    </main>
  );
}
