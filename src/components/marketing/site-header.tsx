"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Icon } from "@/components/icons";
import { Logo } from "@/components/ui";

const LINKS = [
  { href: "#product", label: "Product" },
  { href: "#surfaces", label: "Surfaces" },
  { href: "#modules", label: "Modules" },
  { href: "#pricing", label: "Pricing" },
  { href: "#faq", label: "FAQ" },
];

export function SiteHeader() {
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <header className={`site-header${scrolled ? " scrolled" : ""}`}>
      <div className="container-x">
        <nav className="nav" aria-label="Main">
          <Link href="/" aria-label="restroOS home">
            <Logo />
          </Link>
          <div className="nav-links">
            {LINKS.map((link) => (
              <a key={link.href} href={link.href} className="nav-link">
                {link.label}
              </a>
            ))}
          </div>
          <div className="nav-actions">
            <Link href="/platform/login" className="nav-link nav-login">
              Platform
            </Link>
            <Link href="/login" className="nav-link nav-login">
              Log in
            </Link>
            <Link href="/signup" className="btn btn-primary btn-sm">
              Start free
            </Link>
            <button
              type="button"
              className="icon-btn nav-menu-btn"
              aria-expanded={open}
              aria-controls="mobile-menu"
              aria-label={open ? "Close menu" : "Open menu"}
              onClick={() => setOpen((value) => !value)}
            >
              <Icon name={open ? "x" : "menu"} size={20} />
            </button>
          </div>
        </nav>
        <div id="mobile-menu" className={`mobile-menu${open ? " open" : ""}`}>
          <div className="mobile-menu-inner">
            <div className="mobile-menu-panel">
              {LINKS.map((link) => (
                <a key={link.href} href={link.href} className="nav-link" onClick={() => setOpen(false)}>
                  {link.label}
                  <Icon name="chevron-right" size={16} />
                </a>
              ))}
              <div className="mobile-menu-actions">
                <Link href="/login" className="btn btn-outline btn-block" onClick={() => setOpen(false)}>
                  Staff login
                </Link>
                <Link href="/platform/login" className="btn btn-outline btn-block" onClick={() => setOpen(false)}>
                  Platform console
                </Link>
                <Link href="/signup" className="btn btn-primary btn-block" onClick={() => setOpen(false)}>
                  Start free trial
                </Link>
              </div>
            </div>
          </div>
        </div>
      </div>
    </header>
  );
}
