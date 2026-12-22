"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { Icon, type IconName } from "@/components/icons";
import { Button, Logo } from "@/components/ui";
import { ApiError, api, messageFor } from "@/lib/client";
import { SessionContext, initials, type Session } from "./session";

const NAV: { href: string; label: string; icon: IconName; match: (path: string) => boolean }[] = [
  { href: "/app", label: "Overview", icon: "sparkle", match: (p) => p === "/app" || p === "/app/" },
  { href: "/app/tables", label: "Tables", icon: "table", match: (p) => p.startsWith("/app/tables") },
  { href: "/app/orders", label: "Orders", icon: "receipt", match: (p) => p.startsWith("/app/orders") },
  { href: "/app/kitchen", label: "Kitchen", icon: "chef", match: (p) => p.startsWith("/app/kitchen") },
  { href: "/app/menu", label: "Menu", icon: "book", match: (p) => p.startsWith("/app/menu") },
  { href: "/app/stock", label: "Stock", icon: "package", match: (p) => p.startsWith("/app/stock") },
  { href: "/app/team", label: "Team", icon: "users", match: (p) => p.startsWith("/app/team") },
  { href: "/app/guests", label: "Guests", icon: "calendar", match: (p) => p.startsWith("/app/guests") },
  { href: "/app/settings", label: "Settings", icon: "settings", match: (p) => p.startsWith("/app/settings") },
];

const TITLES: [string, string][] = [
  ["/app/tables", "Floor & tables"],
  ["/app/orders", "Orders"],
  ["/app/kitchen", "Kitchen display"],
  ["/app/menu", "Menu"],
  ["/app/stock", "Stock room"],
  ["/app/team", "Team & roles"],
  ["/app/guests", "Reservations & guests"],
  ["/app/settings", "Outlet settings"],
  ["/app", "Overview"],
];

function titleFor(pathname: string | null): string {
  if (!pathname) return "Overview";
  return TITLES.find(([prefix]) => pathname.startsWith(prefix))?.[1] ?? "Overview";
}

export function AppShell({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [session, setSession] = useState<Session | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    api<Session>("/auth/me")
      .then((me) => {
        if (cancelled) return;
        if (me.memberships.length === 0) {
          router.replace(me.isPlatformAdmin ? "/platform" : "/login");
          return;
        }
        setSession(me);
        setError(null);
      })
      .catch((err) => {
        if (cancelled) return;
        if (err instanceof ApiError && err.code === "unauthorized") {
          router.replace("/login");
          return;
        }
        setError(messageFor(err));
      });
    return () => {
      cancelled = true;
    };
  }, [router, attempt]);

  async function signOut() {
    await api("/auth/logout", { method: "POST" }).catch(() => undefined);
    router.replace("/login");
    router.refresh();
  }

  if (!session) {
    return (
      <div className="auth-page" style={{ placeItems: "center" }}>
        <div className="auth-card" style={{ maxWidth: 420, textAlign: "center" }}>
          <Logo />
          {error ? (
            <>
              <p className="auth-sub" role="alert">
                {error}
              </p>
              <div className="hero-actions" style={{ justifyContent: "center", marginTop: 16 }}>
                <Button onClick={() => setAttempt((n) => n + 1)} icon="refresh">
                  Try again
                </Button>
                <Link href="/login" className="btn btn-outline">
                  <span>Staff login</span>
                </Link>
              </div>
            </>
          ) : (
            <>
              <p className="auth-sub">Opening your workspace…</p>
              <span className="spinner" aria-hidden="true" />
            </>
          )}
        </div>
      </div>
    );
  }

  const currentTitle = titleFor(pathname);
  const membership = session.memberships[0];

  return (
    <SessionContext.Provider value={session}>
      <div className="app-frame">
        <aside className="app-sidebar">
          <div className="app-sidebar-inner">
            <div className="side-brand-row">
              <Link href="/app" aria-label="restroOS workspace">
                <Logo light />
              </Link>
            </div>

            <div className="side-outlet">
              <span className="side-outlet-mark" aria-hidden="true">
                <Icon name="building" size={18} />
              </span>
              <div>
                <strong>{session.restaurant?.name ?? "Restaurant"}</strong>
                <small>{session.outlet?.name ?? "Main outlet"}</small>
              </div>
            </div>

            <nav className="side-nav" aria-label="Workspace">
              <span className="side-section-label">Workspace</span>
              {NAV.map((item) => (
                <Link key={item.href} href={item.href} className={`side-link${item.match(pathname ?? "") ? " active" : ""}`} aria-current={item.match(pathname ?? "") ? "page" : undefined}>
                  <Icon name={item.icon} size={18} />
                  <span>{item.label}</span>
                </Link>
              ))}
            </nav>

            <div className="side-user">
              <span className="avatar" aria-hidden="true">
                {initials(session.user.name)}
              </span>
              <div className="side-user-text">
                <strong>{session.user.name}</strong>
                <small>{membership?.role ? `${membership.role[0].toUpperCase()}${membership.role.slice(1)}` : "Member"}</small>
              </div>
            </div>
            <button type="button" className="side-logout" onClick={signOut}>
              <Icon name="logout" size={18} />
              <span>Sign out</span>
            </button>
          </div>
        </aside>

        <div className="app-main-wrap">
          <header className="app-topbar">
            <div className="app-topbar-title">
              <small>{session.restaurant?.name ?? "Restro OS"}</small>
              <strong>{currentTitle}</strong>
            </div>
            <div className="cluster">
              <Link href="/app/tables" className="icon-btn" aria-label="Open floor map" title="Floor map">
                <Icon name="table" size={19} />
              </Link>
              <button type="button" className="icon-btn" onClick={signOut} aria-label="Sign out" title="Sign out">
                <Icon name="logout" size={19} />
              </button>
            </div>
          </header>
          <main className="app-main">{children}</main>
        </div>

        <nav className="bottom-nav" aria-label="Primary">
          {NAV.map((item) => (
            <Link key={item.href} href={item.href} className={`bottom-link${item.match(pathname ?? "") ? " active" : ""}`} aria-current={item.match(pathname ?? "") ? "page" : undefined}>
              <Icon name={item.icon} size={20} />
              <span>{item.label}</span>
            </Link>
          ))}
        </nav>
      </div>
    </SessionContext.Provider>
  );
}
