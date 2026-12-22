"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { Icon } from "@/components/icons";
import { Logo } from "@/components/ui";

type AuthShellProps = {
  surface: "app" | "platform";
  eyebrow: string;
  quote: ReactNode;
  ticketTitle: string;
  ticketRows: [string, string][];
  ticketFoot: string;
  topNote: string;
  wide?: boolean;
  children: ReactNode;
};

export function AuthShell({ surface, eyebrow, quote, ticketTitle, ticketRows, ticketFoot, topNote, wide, children }: AuthShellProps) {
  return (
    <div className={`auth-page${surface === "platform" ? " auth-platform" : ""}`}>
      <aside className="auth-aside">
        <div className="auth-aside-inner">
          <div>
            <Logo light />
            <p className="auth-quote">{quote}</p>
          </div>
          <div className="auth-ticket" aria-hidden="true">
            <div className="auth-ticket-head">
              <span>{ticketTitle}</span>
              <span className="pulse-dot" style={{ background: "#8fd4b8" }} />
            </div>
            <div className="auth-ticket-lines">
              {ticketRows.map(([label, value]) => (
                <div key={label}>
                  <span>{label}</span>
                  <span>{value}</span>
                </div>
              ))}
            </div>
            <div className="auth-ticket-foot">
              <Icon name="check" size={15} />
              {ticketFoot}
            </div>
          </div>
        </div>
      </aside>
      <div className="auth-main">
        <div className="auth-top">
          <Link href="/" className="btn btn-ghost btn-sm">
            <Icon name="chevron-left" size={16} /> Back to site
          </Link>
          <span className="eyebrow" style={{ margin: 0 }}>
            {topNote}
          </span>
        </div>
        <div className={`auth-card${wide ? " auth-card-wide" : ""}`}>
          <span className="eyebrow">{eyebrow}</span>
          {children}
        </div>
      </div>
    </div>
  );
}
