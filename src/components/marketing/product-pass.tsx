"use client";

import { useState } from "react";
import { Icon, type IconName } from "@/components/icons";

type StageRow = { icon: IconName; title: string; detail: string; status: string };

const STAGES: { id: string; label: string; head: string; meta: string; rows: StageRow[] }[] = [
  {
    id: "serve",
    label: "Order & serve",
    head: "Table map & order firing",
    meta: "Round 2 · T5",
    rows: [
      { icon: "menu", title: "QR ordering", detail: "Guests browse the live menu and order from their table, round by round.", status: "Live" },
      { icon: "table", title: "Floor map", detail: "Every table shows free, occupied or reserved with running total at a glance.", status: "Live" },
      { icon: "users", title: "Table sessions", detail: "Open one session per table and settle a single bill across multiple rounds.", status: "Live" },
    ],
  },
  {
    id: "kitchen",
    label: "Kitchen",
    head: "KDS & station routing",
    meta: "Station A · Kitchen",
    rows: [
      { icon: "chef", title: "Kitchen display", detail: "Tickets land on the station display and advance from preparing to ready.", status: "Live" },
      { icon: "fire", title: "KOT printing", detail: "Each station gets its own ticket with modifiers, notes and round numbers.", status: "Live" },
      { icon: "alert", title: "Low-stock alerts", detail: "Star ingredients raise a signal when stock crosses the reorder threshold.", status: "Live" },
    ],
  },
  {
    id: "billing",
    label: "Billing",
    head: "A till that keeps working offline",
    meta: "Bill #2041 · Paid",
    rows: [
      { icon: "wifi", title: "Offline POS sync", detail: "Bills queue on the device when the line drops and replay safely on reconnect.", status: "Live" },
      { icon: "receipt", title: "GST invoices", detail: "Tax breakup, HSN codes and credit or debit notes for every refund.", status: "Live" },
      { icon: "card", title: "Split payments", detail: "Take cash, UPI, card or wallet against one bill with change and balance tracked.", status: "Live" },
    ],
  },
  {
    id: "stock",
    label: "Stock & buying",
    head: "Recipe-level inventory",
    meta: "8 ingredients · 1 low",
    rows: [
      { icon: "package", title: "Recipes & batches", detail: "Stock deducts by recipe when dishes sell, with batch and expiry tracking.", status: "Live" },
      { icon: "layers", title: "Purchases & scan", detail: "Record supplier bills by scanning the invoice and matching lines to stock.", status: "Live" },
      { icon: "chart", title: "Wastage & variance", detail: "See wastage, transfers and closing variance per outlet and shift.", status: "Live" },
    ],
  },
  {
    id: "growth",
    label: "Growth",
    head: "Guests, offers and insight",
    meta: "This week · +12%",
    rows: [
      { icon: "sparkle", title: "CRM & loyalty", detail: "Guest profiles, points and tiers built from real orders, not a separate tool.", status: "Live" },
      { icon: "bell", title: "Campaigns", detail: "Segment guests by visits and spend, then send offers that track redemptions.", status: "Live" },
      { icon: "chart", title: "Reports & AI insights", detail: "Daily sales, item mix and forecast suggestions read from your own data.", status: "Live" },
    ],
  },
];

export function ProductPass() {
  const [active, setActive] = useState(STAGES[0].id);
  const stage = STAGES.find((item) => item.id === active) ?? STAGES[0];

  return (
    <div>
      <div className="tabs" role="tablist" aria-label="Product stages">
        {STAGES.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            id={`tab-${item.id}`}
            aria-selected={active === item.id}
            aria-controls={`stage-${item.id}`}
            className="tab-btn"
            onClick={() => setActive(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>
      <div className="tab-stage" role="tabpanel" id={`stage-${stage.id}`} aria-labelledby={`tab-${stage.id}`}>
        <div className="stage-head">
          <strong>{stage.head}</strong>
          <span className="ticket-table">{stage.meta}</span>
        </div>
        <div className="stage-rows">
          {stage.rows.map((row) => (
            <div key={row.title} className="stage-row">
              <span className="stage-ico">
                <Icon name={row.icon} size={18} />
              </span>
              <div>
                <strong>{row.title}</strong>
                <small>{row.detail}</small>
              </div>
              <span className="status-pill status-pill-green">{row.status}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
