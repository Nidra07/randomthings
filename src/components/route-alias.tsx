"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";

export function RouteAlias({ to, label }: { to: string; label: string }) {
  const router = useRouter();
  useEffect(() => {
    router.replace(to);
  }, [router, to]);

  return (
    <main className="auth-page">
      <div className="auth-card">
        <span className="eyebrow">Workspace shortcut</span>
        <h1 className="auth-title">{label}</h1>
        <p className="auth-sub">You are being taken to {label.toLowerCase()} in the workspace.</p>
        <Link href={to} className="btn btn-primary btn-block">
          Continue to {label}
        </Link>
      </div>
    </main>
  );
}
