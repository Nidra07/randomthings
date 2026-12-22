"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { Icon, type IconName } from "@/components/icons";
import { Button, Logo } from "@/components/ui";
import { ApiError, api, messageFor } from "@/lib/client";
import { initials, type Session } from "@/components/app/session";

const NAV: { label: string; icon: IconName; href: string; match: (path: string) => boolean }[] = [
  { label: "Overview", icon: "chart", href: "/platform", match: (p) => p === "/platform" || p.startsWith("/platform/overview") },
  { label: "Tenants", icon: "building", href: "/platform/restaurants", match: (p) => p.startsWith("/platform/restaurants") },
  { label: "Plans", icon: "card", href: "/platform/plans", match: (p) => p.startsWith("/platform/plans") },
  {
    label: "Announcements",
    icon: "bell",
    href: "/platform/announcements",
    match: (p) => p.startsWith("/platform/announcements") || p.startsWith("/announcements"),
  },
  {
    label: "Feature flags",
    icon: "settings",
    href: "/platform/flags",
    match: (p) => p.startsWith("/platform/flags") || p.startsWith("/platform/feature-flags"),
  },
  { label: "Expenses", icon: "receipt", href: "/platform/expenses", match: (p) => p.startsWith("/platform/expenses") },
  { label: "Activity", icon: "clock", href: "/platform/activity", match: (p) => p.startsWith("/platform/activity") },
];

function pageTitle(pathname: string): string {
  if (pathname.startsWith("/platform/restaurants/")) return "Tenant detail";
  if (pathname.startsWith("/platform/restaurants")) return "Tenants";
  if (pathname.startsWith("/platform/plans")) return "Plans";
  if (pathname.startsWith("/platform/announcements") || pathname.startsWith("/announcements")) return "Announcements";
  if (pathname.startsWith("/platform/flags") || pathname.startsWith("/platform/feature-flags")) return "Feature flags";
  if (pathname.startsWith("/platform/expenses")) return "Expenses";
  if (pathname.startsWith("/platform/activity")) return "Activity";
  return "Platform overview";
}

export function PlatformShell({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const isLoginRoute = pathname === "/platform/login";
  const [me, setMe] = useState<Session | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (isLoginRoute) return;
    let cancelled = false;
    api<Session>("/auth/me")
      .then((session) => {
        if (cancelled) return;
        if (!session.isPlatformAdmin) {
          router.replace("/platform/login");
          return;
        }
        setMe(session);
        setError(null);
      })
      .catch((err) => {
        if (cancelled) return;
        if (err instanceof ApiError && err.code === "unauthorized") {
          router.replace("/platform/login");
          return;
        }
        setError(messageFor(err));
      });
    return () => {
      cancelled = true;
    };
  }, [router, attempt, isLoginRoute]);

  async function signOut() {
    await api("/auth/logout", { method: "POST" }).catch(() => undefined);
    router.replace("/platform/login");
    router.refresh();
  }

  if (isLoginRoute) return <>{children}</>;

  if (!me) {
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
              </div>
            </>
          ) : (
            <>
              <p className="auth-sub">Opening the platform console…</p>
              <span className="spinner" aria-hidden="true" />
            </>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="app-frame">
      <aside className="app-sidebar">
        <div className="app-sidebar-inner">
          <div className="side-brand-row">
            <Link href="/platform" aria-label="restroOS platform console">
              <Logo light />
            </Link>
          </div>

          <div className="side-outlet">
            <span className="side-outlet-mark" aria-hidden="true">
              <Icon name="shield" size={18} />
            </span>
            <div>
              <strong>Platform console</strong>
              <small>All tenants</small>
            </div>
          </div>

          <nav className="side-nav" aria-label="Platform">
            <span className="side-section-label">Console</span>
            {NAV.map((item) => {
              const active = item.match(pathname);
              return (
                <Link key={item.href} href={item.href} className={active ? "side-link active" : "side-link"} aria-current={active ? "page" : undefined}>
                  <Icon name={item.icon} size={18} />
                  <span>{item.label}</span>
                </Link>
              );
            })}
            <span className="side-section-label">Surfaces</span>
            <Link href="/" className="side-link">
              <Icon name="sparkle" size={18} />
              <span>Marketing site</span>
            </Link>
            <Link href="/app" className="side-link">
              <Icon name="chef" size={18} />
              <span>Staff app</span>
            </Link>
          </nav>

          <div className="side-user">
            <span className="avatar" aria-hidden="true">
              {initials(me.user.name)}
            </span>
            <div className="side-user-text">
              <strong>{me.user.name}</strong>
              <small>Platform admin</small>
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
            <small>Restro OS</small>
            <strong>{pageTitle(pathname)}</strong>
          </div>
          <div className="cluster">
            <Link href="/" className="icon-btn" aria-label="Open marketing site" title="Marketing site">
              <Icon name="sparkle" size={19} />
            </Link>
            <button type="button" className="icon-btn" onClick={signOut} aria-label="Sign out" title="Sign out">
              <Icon name="logout" size={19} />
            </button>
          </div>
        </header>
        <main className="app-main">{children}</main>
      </div>
    </div>
  );
}
