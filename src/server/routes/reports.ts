import { authorize } from "../guards";
import type { Route } from "../router";
import type { AppContext } from "../api";
import {
  dashboardSummary,
  salesReport,
  menuReport,
  financeReport,
  kitchenReport,
  gstReport,
  stockReport,
} from "../services/reports";

function outletFor(c: AppContext, currentOutletId: string): string {
  const requested = c.query.get("outletId");
  if (requested === "all") {
    const role = c.auth?.membership?.role ?? "";
    return role === "owner" || role === "manager" ? "all" : currentOutletId;
  }
  if (requested) {
    const exists = c.db.prepare(`SELECT id FROM outlets WHERE id = ? AND restaurant_id = ?`).get(requested, c.auth?.restaurantId ?? "");
    if (exists) return requested;
  }
  return currentOutletId;
}

function csvEscape(v: unknown): string {
  const s = v == null ? "" : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function toCsv(headers: string[], rows: unknown[][]): string {
  return [headers.map(csvEscape).join(","), ...rows.map((r) => r.map(csvEscape).join(","))].join("\n");
}

export const reportRoutes: Route[] = [
  {
    method: "GET",
    path: "/reports/dashboard",
    handler: async (c) => {
      const t = authorize(c, "dashboard.view");
      return dashboardSummary(c.db, t.restaurantId, outletFor(c, t.outletId));
    },
  },
  {
    method: "GET",
    path: "/reports/sales",
    handler: async (c) => {
      const t = authorize(c, "reports.view");
      return salesReport(c.db, t.restaurantId, outletFor(c, t.outletId), c.query.get("from"), c.query.get("to"));
    },
  },
  {
    method: "GET",
    path: "/reports/menu",
    handler: async (c) => {
      const t = authorize(c, "reports.view");
      return menuReport(c.db, t.restaurantId, outletFor(c, t.outletId), c.query.get("from"), c.query.get("to"));
    },
  },
  {
    method: "GET",
    path: "/reports/finance",
    handler: async (c) => {
      const t = authorize(c, "reports.finance");
      return financeReport(c.db, t.restaurantId, outletFor(c, t.outletId), c.query.get("from"), c.query.get("to"));
    },
  },
  {
    method: "GET",
    path: "/reports/kitchen",
    handler: async (c) => {
      const t = authorize(c, "reports.view");
      return kitchenReport(c.db, t.restaurantId, outletFor(c, t.outletId), c.query.get("from"), c.query.get("to"));
    },
  },
  {
    method: "GET",
    path: "/reports/gst",
    handler: async (c) => {
      const t = authorize(c, "reports.finance");
      return gstReport(c.db, t.restaurantId, outletFor(c, t.outletId), c.query.get("from"), c.query.get("to"));
    },
  },
  {
    method: "GET",
    path: "/reports/stock",
    handler: async (c) => {
      const t = authorize(c, "inventory.view");
      return stockReport(c.db, t.restaurantId);
    },
  },
  {
    method: "GET",
    path: "/reports/export",
    handler: async (c) => {
      const type = c.query.get("type") || "sales";
      const from = c.query.get("from") || undefined;
      const to = c.query.get("to") || undefined;
      let csv = "";
      let filename = `${type}.csv`;
      if (type === "gst") {
        const t = authorize(c, "reports.finance");
        const data = gstReport(c.db, t.restaurantId, outletFor(c, t.outletId), from, to);
        csv = toCsv(
          ["bill_number", "issued_at", "status", "customer_name", "customer_gstin", "taxable_paise", "cgst_paise", "sgst_paise", "igst_paise", "total_paise"],
          (data.invoices as Record<string, unknown>[]).map((i) => [
            i.bill_number,
            i.issued_at,
            i.status,
            i.customer_name,
            i.customer_gstin,
            i.taxable_paise,
            i.cgst_paise,
            i.sgst_paise,
            i.igst_paise,
            i.total_paise,
          ])
        );
        filename = `gst-invoices-${from || ""}-${to || ""}.csv`;
      } else if (type === "menu") {
        const t = authorize(c, "reports.view");
        const data = menuReport(c.db, t.restaurantId, outletFor(c, t.outletId), from, to);
        csv = toCsv(
          ["item", "qty_sold", "revenue_paise", "taxable_paise"],
          (data.items as Record<string, unknown>[]).map((i) => [i.name, i.qty, i.revenue_paise, i.taxable_paise])
        );
        filename = `menu-sales-${from || ""}-${to || ""}.csv`;
      } else {
        const t = authorize(c, "reports.view");
        const data = salesReport(c.db, t.restaurantId, outletFor(c, t.outletId), from, to);
        csv = toCsv(
          ["day", "bills", "total_paise", "discount_paise", "tax_paise"],
          (data.daily as Record<string, unknown>[]).map((d) => [d.day, d.bills, d.total_paise, d.discount_paise, d.tax_paise])
        );
        filename = `sales-${from || ""}-${to || ""}.csv`;
      }
      return new Response(csv, {
        status: 200,
        headers: {
          "content-type": "text/csv; charset=utf-8",
          "content-disposition": `attachment; filename="${filename}"`,
        },
      });
    },
  },
];
