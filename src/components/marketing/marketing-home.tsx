"use client";

import Image from "next/image";
import Link from "next/link";
import { Icon } from "@/components/icons";
import { ButtonLink, Logo } from "@/components/ui";
import { PricingGrid, type PlanCard } from "./pricing";
import { ProductPass } from "./product-pass";
import { SiteHeader } from "./site-header";

const TICKER = [
  "QR ordering",
  "Table sessions",
  "KOT & KDS routing",
  "Offline POS",
  "GST invoices",
  "Credit & debit notes",
  "Recipe stock",
  "Purchase batches",
  "Approvals & audit log",
  "Reservations",
  "CRM & loyalty",
  "Multi-outlet",
  "AI menu insights",
  "Platform console",
];

const FLOOR_TABLES = [
  { name: "T1", seats: "4 seats" },
  { name: "T2", seats: "4 seats", state: "active", note: "3 items" },
  { name: "T3", seats: "2 seats" },
  { name: "T4", seats: "2 seats", state: "warn", note: "Bill" },
  { name: "T5", seats: "6 seats", state: "active", note: "QR order" },
  { name: "T6", seats: "4 seats" },
  { name: "T7", seats: "4 seats" },
  { name: "T8", seats: "2 seats", state: "active", note: "2 items" },
];

const MODULE_GROUPS = [
  { code: "M01 · M02", title: "Onboarding, auth & staff · Storefront & QR", body: "Restaurant signup, roles, OTP login, guest menu and table QR codes." },
  { code: "M03 · M04", title: "Ordering & tables · Delivery & riders", body: "Dine-in and takeaway orders, table sessions, delivery proof and rider payouts." },
  { code: "M05 · M06", title: "Menu & catalog · Inventory & purchasing", body: "Categories, modifiers, combos, recipes, purchase scanning and stock batches." },
  { code: "M07 · M08", title: "Kitchen, KDS & printing · POS & offline billing", body: "Station routing, KOT printing, device sync and a till that queues offline." },
  { code: "M09 · M10", title: "Payments · GST invoicing", body: "Split payments, refunds, GSTIN and place-of-supply checks, credit notes." },
  { code: "M11 · M12", title: "Loss control & cash · Reservations", body: "Manager approvals, cash drawer variance, booking slots and deposits." },
  { code: "M13 · M14", title: "CRM, loyalty & marketing · Reports", body: "Guest profiles, points, campaigns, daily sales, item mix and dashboards." },
  { code: "M15 · M16", title: "Platform admin & subscriptions · Multi-outlet", body: "Tenant console, plans, feature flags, expenses and outlet-scoped settings." },
  { code: "M17 · M18", title: "AI features · PWA, SEO & integrations", body: "Menu and purchase scanning, upsell suggestions, offline app shell and public pages." },
];

const FAQS = [
  {
    q: "Does billing keep working when the internet drops?",
    a: "Yes. The POS queues bills and stock movements on the device and replays them with idempotency keys when the connection returns, so a retry never creates a duplicate.",
  },
  {
    q: "Is it GST compliant?",
    a: "Tax rates are read from your restaurant configuration rather than hardcoded. Bills carry GSTIN, place of supply and a tax breakup, and refunds are posted as credit or debit notes.",
  },
  {
    q: "Can I run more than one outlet?",
    a: "Every restaurant can hold multiple outlets. Settings, reports, tables and stock movements are scoped per outlet, and staff can switch outlet from the app.",
  },
  {
    q: "How do staff permissions work?",
    a: "Owner, manager, cashier, waiter and kitchen roles each have their own permission set. Discounts, voids and price overrides can require a manager PIN and leave an audit trail.",
  },
  {
    q: "How does QR ordering work for guests?",
    a: "Each table gets a QR code that opens the live storefront menu. Guests order from their phone, rounds attach to the table session, and the kitchen receives the ticket immediately.",
  },
  {
    q: "Is my restaurant data separated from other tenants?",
    a: "Every tenant query is scoped by restaurant id, with isolation covered by tests. Platform-level views are limited to platform admins.",
  },
];

function BrandMark() {
  return <Logo light compact />;
}

export function MarketingHome({ plans }: { plans: PlanCard[] }) {
  return (
    <>
      <SiteHeader />
      <main>
        <section className="hero">
          <div className="container-x hero-grid">
            <div className="hero-copy reveal">
              <span className="eyebrow">Restaurant operating system</span>
              <h1 className="display-xl">
                Run the whole shift from one <span className="hero-mark">pass</span>.
              </h1>
              <p className="lede">
                Restro OS connects your QR storefront, kitchen display, billing counter, stock and platform console on one backend built for
                Indian GST restaurants.
              </p>
              <div className="hero-actions" style={{ marginTop: 26 }}>
                <ButtonLink href="/signup" size="lg" iconRight="arrow-right">
                  Start free trial
                </ButtonLink>
                <ButtonLink href="/login" variant="outline" size="lg" icon="play">
                  Open the live demo
                </ButtonLink>
              </div>
              <div className="hero-meta" style={{ marginTop: 22 }}>
                <span>
                  <Icon name="check" size={16} /> GST invoices &amp; credit notes
                </span>
                <span>
                  <Icon name="check" size={16} /> Offline-ready POS billing
                </span>
                <span>
                  <Icon name="check" size={16} /> 18 modules on one backend
                </span>
              </div>
            </div>

            <div className="reveal delay-2">
              <div className="pass-board" aria-label="Kitchen pass preview">
                <div className="board-bar">
                  <span className="board-brand">
                    <span className="brand-mark" aria-hidden="true">
                      <span />
                      <span />
                      <span />
                    </span>
                    Kitchen pass
                  </span>
                  <span className="board-meta">
                    <span className="pulse-dot" aria-hidden="true" /> Live · Service
                  </span>
                </div>
                <div className="board-body">
                  <div>
                    <p className="board-label" style={{ marginBottom: 8 }}>
                      Floor
                    </p>
                    <div className="board-tables">
                      {FLOOR_TABLES.map((table) => (
                        <div key={table.name} className={`board-table${table.state ? ` ${table.state}` : ""}`}>
                          {table.name}
                          <small>{table.note ?? table.seats}</small>
                        </div>
                      ))}
                    </div>
                  </div>
                  <div className="board-side">
                    <div className="board-ticket">
                      <div className="ticket-top">
                        <div>
                          <span className="ticket-table">Table 5 · 2 guests</span>
                          <div className="ticket-id">KOT #1042</div>
                        </div>
                        <span className="status-pill status-pill-amber">Preparing</span>
                      </div>
                      <div className="ticket-lines">
                        <div className="ticket-line">
                          <span>Butter Chicken × 1</span>
                          <span>₹420</span>
                        </div>
                        <div className="ticket-line">
                          <span>Garlic Naan × 2</span>
                          <span>₹150</span>
                        </div>
                        <div className="ticket-line">
                          <span>Sweet Lassi × 1</span>
                          <span>₹90</span>
                        </div>
                      </div>
                      <div className="ticket-total">
                        <span>Total incl. GST</span>
                        <span>₹693</span>
                      </div>
                      <div className="ticket-fired">
                        <span className="pulse-dot" aria-hidden="true" /> Fired to Kitchen · Station A
                      </div>
                    </div>
                    <p className="board-note">
                      Tables update live as orders fire. Open any table on the floor view to add a round or send it straight to the kitchen.
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        <div className="ticker" aria-hidden="true">
          <div className="ticker-track">
            {[0, 1].map((copy) => (
              <span key={copy}>
                {TICKER.map((item) => (
                  <span key={item}>{item}</span>
                ))}
              </span>
            ))}
          </div>
        </div>

        <section className="section section-tight" id="surfaces">
          <div className="container-x">
            <div className="section-head">
              <span className="eyebrow">Three surfaces</span>
              <h2 className="display-lg">One backend. Three surfaces that stay in step.</h2>
              <p className="lede">
                A public website for owners evaluating Restro OS, a console for the platform team, and the staff app your floor, kitchen and counter
                actually use during service.
              </p>
            </div>
            <div className="surface-grid">
              <article className="surface-card surface-card-main">
                <span className="surface-tag">
                  <Icon name="chef" size={15} /> Staff app
                </span>
                <h3>Floor, kitchen and counter in one pass</h3>
                <p>
                  Live table map, order firing, KDS tickets and billing, all scoped to the signed-in outlet and the staff member&apos;s role.
                </p>
                <div className="surface-visual">
                  <div className="mini-dash">
                    <div className="mini-dash-top">
                      <span>Today · Spice Route Kitchen</span>
                      <strong>₹18,240</strong>
                    </div>
                    <div className="mini-stats">
                      <div className="mini-stat">
                        <small>Orders</small>
                        <strong>42</strong>
                      </div>
                      <div className="mini-stat">
                        <small>Avg bill</small>
                        <strong>₹434</strong>
                      </div>
                      <div className="mini-stat">
                        <small>Live tables</small>
                        <strong>3</strong>
                      </div>
                    </div>
                    <div className="mini-bars" aria-hidden="true">
                      {[38, 52, 44, 70, 58, 92, 76].map((height, i) => (
                        <span key={i} className="mini-bar" style={{ height: `${height}%` }} />
                      ))}
                    </div>
                  </div>
                </div>
              </article>

              <article className="surface-card">
                <span className="surface-tag">
                  <Icon name="menu" size={15} /> Marketing site
                </span>
                <h3>A storefront that answers before the phone rings</h3>
                <p>Live plan pricing from the same database that bills tenants, product tour, answers to common questions and a one-tap trial.</p>
                <div className="surface-visual">
                  <div className="mini-ticket-stack">
                    <div className="mini-ticket-row">
                      <div>
                        <strong>Live plans</strong>
                        <small>Pricing read from the plans table</small>
                      </div>
                      <Icon name="card" size={18} />
                    </div>
                    <div className="mini-ticket-row">
                      <div>
                        <strong>One-tap signup</strong>
                        <small>Creates restaurant, outlet and owner</small>
                      </div>
                      <Icon name="arrow-right" size={18} />
                    </div>
                  </div>
                </div>
              </article>

              <article className="surface-card">
                <span className="surface-tag">
                  <Icon name="building" size={15} /> Platform console
                </span>
                <h3>Every tenant, plan and rupee in one view</h3>
                <p>Track MRR, GMV and plan mix across restaurants, then open a tenant to see subscription status and activity.</p>
                <div className="surface-visual">
                  <div className="mini-platform">
                    <div className="mini-platform-row">
                      <strong>Spice Route Kitchen</strong>
                      <small>Growth · Active</small>
                      <div className="progress">
                        <span style={{ width: "72%" }} />
                      </div>
                    </div>
                    <div className="mini-platform-row">
                      <strong>Coastal Catch</strong>
                      <small>Starter · Trial</small>
                      <div className="progress">
                        <span style={{ width: "38%" }} />
                      </div>
                    </div>
                  </div>
                </div>
              </article>
            </div>
          </div>
        </section>

        <section className="section section-paper section-tight" id="product">
          <div className="container-x split-layout">
            <div>
              <div className="section-head" style={{ marginBottom: 0 }}>
                <span className="eyebrow">Product pass</span>
                <h2 className="display-lg">Walk a ticket from table to till.</h2>
                <p className="lede">
                  Pick a station to see what the team sees. Every step below is backed by the same API the staff app calls in production.
                </p>
              </div>
            </div>
            <ProductPass />
          </div>
        </section>

        <section className="section section-tight" id="modules">
          <div className="container-x">
            <div className="section-head">
              <span className="eyebrow">Modules</span>
              <h2 className="display-lg">Eighteen modules, one pass.</h2>
              <p className="lede">Start with QR ordering and billing, then switch on inventory, CRM, delivery and AI features as you grow.</p>
            </div>
            <div className="steps-list">
              {MODULE_GROUPS.map((group, index) => (
                <div key={group.code} className="step-row">
                  <span className="step-no">{String(index + 1).padStart(2, "0")}</span>
                  <div>
                    <h3>{group.title}</h3>
                    <p>
                      <strong style={{ fontWeight: 700 }}>{group.code}</strong> · {group.body}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="proof-band" aria-label="Product facts">
          <div className="container-x proof-grid">
            <div className="proof-item">
              <strong className="tnum">18</strong>
              <span>modules on one shared backend</span>
            </div>
            <div className="proof-item">
              <strong className="tnum">3</strong>
              <span>surfaces, one account system</span>
            </div>
            <div className="proof-item">
              <strong className="tnum">5</strong>
              <span>staff roles with per-action permissions</span>
            </div>
            <div className="proof-item">
              <strong className="tnum">1</strong>
              <span>database, tenant-scoped on every query</span>
            </div>
          </div>
        </section>

        <section className="section section-ink section-tight">
          <div className="container-x editorial-grid">
            <div className="editorial-copy">
              <span className="eyebrow">Built for service</span>
              <h2 className="pull-quote" style={{ marginTop: 14 }}>
                Built for the <em>8pm rush</em>, not the demo.
              </h2>
              <p className="lede" style={{ marginTop: 18 }}>
                Orders are priced on the server, idempotent writes stop double taps from duplicating a bill, and manager approvals leave an audit row
                everyone can trust the next morning.
              </p>
              <ul className="editorial-points">
                <li>
                  <Icon name="check" size={17} />
                  <span>Idempotent order, bill and payment endpoints for flaky connections.</span>
                </li>
                <li>
                  <Icon name="check" size={17} />
                  <span>Money stored in integer paise and formatted for INR everywhere.</span>
                </li>
                <li>
                  <Icon name="check" size={17} />
                  <span>Audit log on money, void, discount and price actions.</span>
                </li>
              </ul>
            </div>
            <div className="photo-frame photo-frame-wide">
              <Image src="/stock/kitchen-pass.jpg" alt="Chefs plating dishes on the kitchen pass during service" fill sizes="(min-width: 920px) 620px, 100vw" />
              <p className="photo-caption">Station routing keeps the pass moving when tickets stack up.</p>
            </div>
          </div>
        </section>

        <section className="section section-tight">
          <div className="container-x split-layout">
            <div className="photo-frame photo-frame-tall">
              <Image src="/stock/service-floor.jpg" alt="A restaurant dining floor set for evening service" fill sizes="(min-width: 920px) 460px, 100vw" />
              <p className="photo-caption">From the first QR scan to the closing report, the floor stays in one view.</p>
            </div>
            <div>
              <div className="section-head" style={{ marginBottom: 0 }}>
                <span className="eyebrow">Going live</span>
                <h2 className="display-lg">Serving the same evening you sign up.</h2>
              </div>
              <div className="steps-list">
                <div className="step-row">
                  <span className="step-no">01</span>
                  <div>
                    <h3>Create your restaurant</h3>
                    <p>Signup sets up the restaurant, main outlet, default tax settings and kitchen station in one step.</p>
                  </div>
                </div>
                <div className="step-row">
                  <span className="step-no">02</span>
                  <div>
                    <h3>Add menu, tables and staff</h3>
                    <p>Load categories and dishes, lay out areas and tables, then invite managers and cashiers with their roles.</p>
                  </div>
                </div>
                <div className="step-row">
                  <span className="step-no">03</span>
                  <div>
                    <h3>Fire the first order</h3>
                    <p>Open a table, add a round and send it to the kitchen. The KOT reaches the station display immediately.</p>
                  </div>
                </div>
                <div className="step-row">
                  <span className="step-no">04</span>
                  <div>
                    <h3>Read the day at closing</h3>
                    <p>Sales, payment mix, top items and low-stock signals are waiting on the overview screen.</p>
                  </div>
                </div>
              </div>
              <div className="hero-actions" style={{ marginTop: 26 }}>
                <ButtonLink href="/signup" iconRight="arrow-right">
                  Create your restaurant
                </ButtonLink>
                <ButtonLink href="/app" variant="outline">
                  See the staff app
                </ButtonLink>
              </div>
            </div>
          </div>
        </section>

        <section className="section section-paper section-tight" id="pricing">
          <div className="container-x">
            <div className="section-head section-head-center">
              <span className="eyebrow">Pricing</span>
              <h2 className="display-lg">Simple plans, billed monthly.</h2>
              <p className="lede">Start on a trial, pick the plan that matches your outlets and modules. Prices shown live from Restro OS.</p>
            </div>
            <PricingGrid plans={plans} />
            <p className="price-addon">
              <span>Prices in INR, billed monthly. GST extra as applicable.</span>
              <span>·</span>
              <span>Switch or cancel from the platform console.</span>
            </p>
          </div>
        </section>

        <section className="section section-tight" id="faq">
          <div className="container-x">
            <div className="section-head">
              <span className="eyebrow">FAQ</span>
              <h2 className="display-lg">Questions owners ask before switching.</h2>
            </div>
            <div className="faq-list">
              {FAQS.map((item) => (
                <details key={item.q} className="faq-item">
                  <summary>
                    <span>{item.q}</span>
                    <Icon name="plus" size={18} />
                  </summary>
                  <p>{item.a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        <section className="cta-band">
          <div className="container-x">
            <div className="cta-inner">
              <div>
                <span className="eyebrow">Ready when you are</span>
                <h2 className="display-lg" style={{ marginTop: 10 }}>
                  Run tonight&apos;s service on Restro OS.
                </h2>
                <p>Create a restaurant in minutes, or sign in to the seeded demo workspace and fire an order at the pass.</p>
              </div>
              <div className="cta-actions">
                <ButtonLink href="/signup" size="lg" iconRight="arrow-right">
                  Start free
                </ButtonLink>
                <ButtonLink href="/login" variant="outline" size="lg">
                  Staff login
                </ButtonLink>
                <Link href="/platform/login" className="nav-link" style={{ color: "rgba(255,248,238,0.8)" }}>
                  Platform console
                </Link>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="site-footer">
        <div className="container-x">
          <div className="footer-grid">
            <div className="footer-brand">
              <BrandMark />
              <p>One backend for QR ordering, kitchen display, offline billing, inventory, CRM and the platform console.</p>
            </div>
            <div className="footer-col">
              <h4>Product</h4>
              <div className="footer-links">
                <a href="#product">Product pass</a>
                <a href="#modules">Modules</a>
                <a href="#pricing">Pricing</a>
                <a href="#faq">FAQ</a>
              </div>
            </div>
            <div className="footer-col">
              <h4>Access</h4>
              <div className="footer-links">
                <Link href="/login">Staff login</Link>
                <Link href="/signup">Create an account</Link>
                <Link href="/platform/login">Platform console</Link>
              </div>
            </div>
          </div>
          <div className="fine-print">
            <span>© {new Date().getFullYear()} Restro OS. All prices in INR.</span>
            <span>Photography from Pixabay: dnovac, Pexels.</span>
          </div>
        </div>
      </footer>
    </>
  );
}
