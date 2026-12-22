import { type DB } from "@/lib/db";
import { getSettingsMap } from "@/lib/settings";

function outletClause(outletId: string | null | undefined, alias = ""): { sql: string; params: string[] } {
  const prefix = alias ? `${alias}.` : "";
  if (!outletId || outletId === "all") return { sql: "", params: [] };
  return { sql: ` AND ${prefix}outlet_id = ?`, params: [outletId] };
}

export function resolveRange(from?: string | null, to?: string | null): { fromIso: string; toIso: string; fromDate: string; toDate: string } {
  const today = new Date().toISOString().slice(0, 10);
  const fromDate = /^\d{4}-\d{2}-\d{2}$/.test(from || "") ? from! : today;
  const toDate = /^\d{4}-\d{2}-\d{2}$/.test(to || "") ? to! : fromDate;
  const start = new Date(`${fromDate}T00:00:00.000Z`);
  const end = new Date(`${toDate}T00:00:00.000Z`);
  end.setUTCDate(end.getUTCDate() + 1);
  return { fromIso: start.toISOString(), toIso: end.toISOString(), fromDate, toDate };
}

export function dashboardSummary(db: DB, restaurantId: string, outletId: string) {
  const { fromIso, toIso } = resolveRange();
  const sales = db
    .prepare(
      `SELECT COALESCE(SUM(total_paise), 0) AS total, COUNT(*) AS bills FROM bills WHERE restaurant_id = ? AND outlet_id = ? AND status IN ('paid','partially_refunded','refunded') AND issued_at >= ? AND issued_at < ?`
    )
    .get(restaurantId, outletId, fromIso, toIso) as { total: number; bills: number };
  const refunds = db
    .prepare(
      `SELECT COALESCE(SUM(amount_paise), 0) AS total FROM refunds WHERE restaurant_id = ? AND outlet_id = ? AND created_at >= ? AND created_at < ?`
    )
    .get(restaurantId, outletId, fromIso, toIso) as { total: number };
  const orderCounts = db
    .prepare(
      `SELECT
        SUM(CASE WHEN status IN ('placed','pending_approval','accepted','preparing','ready') THEN 1 ELSE 0 END) AS open_orders,
        SUM(CASE WHEN status = 'completed' AND completed_at >= ? AND completed_at < ? THEN 1 ELSE 0 END) AS completed_today,
        COUNT(*) AS total_today
       FROM orders WHERE restaurant_id = ? AND outlet_id = ? AND placed_at >= ? AND placed_at < ?`
    )
    .get(fromIso, toIso, restaurantId, outletId, fromIso, toIso) as { open_orders: number; completed_today: number; total_today: number };
  const tables = db
    .prepare(`SELECT COUNT(*) AS total, SUM(CASE WHEN status = 'occupied' THEN 1 ELSE 0 END) AS occupied FROM dining_tables WHERE restaurant_id = ? AND outlet_id = ? AND deleted_at IS NULL`)
    .get(restaurantId, outletId) as { total: number; occupied: number };
  const lowStock = db
    .prepare(
      `SELECT id, name, unit, stock_qty, low_stock_threshold FROM ingredients WHERE restaurant_id = ? AND deleted_at IS NULL AND active = 1 AND low_stock_threshold > 0 AND stock_qty <= low_stock_threshold ORDER BY stock_qty ASC LIMIT 10`
    )
    .all(restaurantId) as { id: string; name: string; unit: string; stock_qty: number; low_stock_threshold: number }[];
  const assistance = db
    .prepare(`SELECT a.*, t.name AS table_name FROM assistance_requests a LEFT JOIN dining_tables t ON t.id = a.table_id WHERE a.restaurant_id = ? AND a.outlet_id = ? AND a.status = 'open' ORDER BY a.created_at DESC LIMIT 10`)
    .all(restaurantId, outletId);
  const recentOrders = db
    .prepare(
      `SELECT o.id, o.order_number, o.channel, o.status, o.total_paise, o.customer_name, o.placed_at, o.table_id, t.name AS table_name
       FROM orders o LEFT JOIN dining_tables t ON t.id = o.table_id
       WHERE o.restaurant_id = ? AND o.outlet_id = ? AND o.placed_at >= ? AND o.placed_at < ?
       ORDER BY o.placed_at DESC LIMIT 10`
    )
    .all(restaurantId, outletId, fromIso, toIso);
  const topItems = db
    .prepare(
      `SELECT bl.name, SUM(bl.qty) AS qty, SUM(bl.total_paise) AS revenue_paise
       FROM bill_lines bl JOIN bills b ON b.id = bl.bill_id
       WHERE b.restaurant_id = ? AND b.outlet_id = ? AND b.status IN ('paid','partially_refunded') AND b.issued_at >= ? AND b.issued_at < ?
       GROUP BY bl.name ORDER BY qty DESC LIMIT 5`
    )
    .all(restaurantId, outletId, fromIso, toIso);
  const pendingReservations = db
    .prepare(`SELECT COUNT(*) AS c FROM reservations WHERE restaurant_id = ? AND outlet_id = ? AND status IN ('pending','confirmed') AND reserved_at >= ?`)
    .get(restaurantId, outletId, fromIso) as { c: number };
  const notifications = db
    .prepare(`SELECT * FROM notifications WHERE restaurant_id = ? AND (outlet_id = ? OR outlet_id IS NULL) ORDER BY created_at DESC LIMIT 8`)
    .all(restaurantId, outletId);
  return {
    today: new Date().toISOString().slice(0, 10),
    sales_paise: sales.total,
    bills_today: sales.bills,
    refunds_paise: refunds.total,
    open_orders: orderCounts.open_orders ?? 0,
    completed_today: orderCounts.completed_today ?? 0,
    orders_today: orderCounts.total_today ?? 0,
    tables_total: tables.total,
    tables_occupied: tables.occupied ?? 0,
    low_stock: lowStock,
    assistance_requests: assistance,
    recent_orders: recentOrders,
    top_items: topItems,
    pending_reservations: pendingReservations.c,
    notifications,
  };
}

export function salesReport(db: DB, restaurantId: string, outletId: string, from?: string | null, to?: string | null) {
  const { fromIso, toIso, fromDate, toDate } = resolveRange(from, to);
  const oc = outletClause(outletId);
  const totals = db
    .prepare(
      `SELECT COUNT(*) AS bills, COALESCE(SUM(subtotal_paise),0) AS subtotal_paise, COALESCE(SUM(discount_paise),0) AS discount_paise,
              COALESCE(SUM(taxable_paise_sum),0) AS x, COALESCE(SUM(cgst_paise + sgst_paise + igst_paise),0) AS tax_paise, COALESCE(SUM(total_paise),0) AS total_paise
       FROM (SELECT b.*, (b.subtotal_paise - b.discount_paise) AS taxable_paise_sum FROM bills b WHERE b.restaurant_id = ? ${oc.sql} AND b.status IN ('paid','partially_refunded','refunded') AND b.issued_at >= ? AND b.issued_at < ?)`
    )
    .get(restaurantId, ...oc.params, fromIso, toIso) as Record<string, number>;
  const daily = db
    .prepare(
      `SELECT substr(issued_at, 1, 10) AS day, COUNT(*) AS bills, COALESCE(SUM(total_paise),0) AS total_paise, COALESCE(SUM(discount_paise),0) AS discount_paise, COALESCE(SUM(cgst_paise + sgst_paise + igst_paise),0) AS tax_paise
       FROM bills WHERE restaurant_id = ? ${oc.sql} AND status IN ('paid','partially_refunded','refunded') AND issued_at >= ? AND issued_at < ?
       GROUP BY substr(issued_at, 1, 10) ORDER BY day ASC`
    )
    .all(restaurantId, ...oc.params, fromIso, toIso);
  const byChannel = db
    .prepare(
      `SELECT o.channel, COUNT(DISTINCT o.id) AS orders, COALESCE(SUM(o.total_paise),0) AS total_paise
       FROM orders o WHERE o.restaurant_id = ? ${oc.sql.replace("outlet_id", "o.outlet_id")} AND o.status != 'cancelled' AND o.status != 'rejected' AND o.placed_at >= ? AND o.placed_at < ?
       GROUP BY o.channel`
    )
    .all(restaurantId, ...oc.params, fromIso, toIso);
  const byPayment = db
    .prepare(
      `SELECT method, COUNT(*) AS count, COALESCE(SUM(amount_paise),0) AS amount_paise
       FROM payments WHERE restaurant_id = ? ${oc.sql} AND status = 'success' AND created_at >= ? AND created_at < ?
       GROUP BY method`
    )
    .all(restaurantId, ...oc.params, fromIso, toIso);
  const refunds = db
    .prepare(`SELECT COALESCE(SUM(amount_paise),0) AS total FROM refunds WHERE restaurant_id = ? ${oc.sql} AND created_at >= ? AND created_at < ?`)
    .get(restaurantId, ...oc.params, fromIso, toIso) as { total: number };
  const expenses = db
    .prepare(`SELECT COALESCE(SUM(amount_paise),0) AS total FROM expenses WHERE restaurant_id = ? ${oc.sql} AND spent_at >= ? AND spent_at < ?`)
    .get(restaurantId, ...oc.params, fromIso, toIso) as { total: number };
  return {
    range: { from: fromDate, to: toDate },
    totals: {
      ...totals,
      refunds_paise: refunds.total,
      expenses_paise: expenses.total,
      net_sales_paise: (totals.total_paise || 0) - refunds.total,
    },
    daily,
    by_channel: byChannel,
    by_payment: byPayment,
  };
}

export function menuReport(db: DB, restaurantId: string, outletId: string, from?: string | null, to?: string | null) {
  const { fromIso, toIso, fromDate, toDate } = resolveRange(from, to);
  const oc = outletClause(outletId, "b");
  const items = db
    .prepare(
      `SELECT bl.name, bl.item_id, SUM(bl.qty) AS qty, SUM(bl.total_paise) AS revenue_paise, SUM(bl.taxable_paise) AS taxable_paise
       FROM bill_lines bl JOIN bills b ON b.id = bl.bill_id
       WHERE b.restaurant_id = ? ${oc.sql} AND b.status IN ('paid','partially_refunded') AND b.issued_at >= ? AND b.issued_at < ?
       GROUP BY bl.name, bl.item_id ORDER BY revenue_paise DESC LIMIT 50`
    )
    .all(restaurantId, ...oc.params, fromIso, toIso);
  const itemsInPeriod = db
    .prepare(`SELECT COUNT(*) AS c FROM orders WHERE restaurant_id = ? ${oc.sql.replace("b.outlet_id", "outlet_id")} AND placed_at >= ? AND placed_at < ?`)
    .get(restaurantId, ...oc.params, fromIso, toIso);
  return { range: { from: fromDate, to: toDate }, items, orders: (itemsInPeriod as { c: number }).c };
}

export function financeReport(db: DB, restaurantId: string, outletId: string, from?: string | null, to?: string | null) {
  const sales = salesReport(db, restaurantId, outletId, from, to);
  const oc = outletClause(outletId);
  const { fromIso, toIso } = resolveRange(from, to);
  const payables = db
    .prepare(`SELECT COALESCE(SUM(total_paise),0) AS total FROM purchases WHERE restaurant_id = ? ${oc.sql} AND purchased_at >= ? AND purchased_at < ?`)
    .get(restaurantId, ...oc.params, fromIso, toIso) as { total: number };
  const expensesByCategory = db
    .prepare(
      `SELECT category, COALESCE(SUM(amount_paise),0) AS amount_paise FROM expenses WHERE restaurant_id = ? ${oc.sql} AND spent_at >= ? AND spent_at < ? GROUP BY category ORDER BY amount_paise DESC`
    )
    .all(restaurantId, ...oc.params, fromIso, toIso);
  return {
    ...sales,
    purchases_paise: payables.total,
    expenses_by_category: expensesByCategory,
    gross_profit_paise: sales.totals.net_sales_paise - payables.total - sales.totals.expenses_paise,
  };
}

export function kitchenReport(db: DB, restaurantId: string, outletId: string, from?: string | null, to?: string | null) {
  const { fromIso, toIso, fromDate, toDate } = resolveRange(from, to);
  const oc = outletClause(outletId);
  const kots = db
    .prepare(
      `SELECT COUNT(*) AS total, SUM(CASE WHEN status = 'done' THEN 1 ELSE 0 END) AS done,
              AVG(CASE WHEN ready_at IS NOT NULL AND started_at IS NOT NULL THEN (julianday(ready_at) - julianday(started_at)) * 1440 END) AS avg_prep_minutes
       FROM kots WHERE restaurant_id = ? ${oc.sql} AND created_at >= ? AND created_at < ?`
    )
    .get(restaurantId, ...oc.params, fromIso, toIso) as { total: number; done: number; avg_prep_minutes: number | null };
  const byStation = db
    .prepare(
      `SELECT s.name AS station, COUNT(k.id) AS kots FROM kots k LEFT JOIN stations s ON s.id = k.station_id
       WHERE k.restaurant_id = ? ${oc.sql.replace("outlet_id", "k.outlet_id")} AND k.created_at >= ? AND k.created_at < ?
       GROUP BY s.name`
    )
    .all(restaurantId, ...oc.params, fromIso, toIso);
  const printFailures = db
    .prepare(`SELECT COUNT(*) AS c FROM print_jobs WHERE restaurant_id = ? ${oc.sql} AND status = 'failed' AND created_at >= ? AND created_at < ?`)
    .get(restaurantId, ...oc.params, fromIso, toIso) as { c: number };
  return { range: { from: fromDate, to: toDate }, kots, by_station: byStation, print_failures: printFailures.c };
}

export function gstReport(db: DB, restaurantId: string, outletId: string, from?: string | null, to?: string | null) {
  const { fromIso, toIso, fromDate, toDate } = resolveRange(from, to);
  const oc = outletClause(outletId, "b");
  const summary = db
    .prepare(
      `SELECT COALESCE(SUM(b.subtotal_paise),0) AS gross_paise, COALESCE(SUM(b.discount_paise),0) AS discount_paise,
              COALESCE(SUM(bl.taxable_paise),0) AS taxable_paise, COALESCE(SUM(bl.cgst_paise),0) AS cgst_paise,
              COALESCE(SUM(bl.sgst_paise),0) AS sgst_paise, COALESCE(SUM(bl.igst_paise),0) AS igst_paise,
              COALESCE(SUM(b.total_paise),0) AS invoice_total_paise, COUNT(DISTINCT b.id) AS invoices
       FROM bills b LEFT JOIN bill_lines bl ON bl.bill_id = b.id AND bl.restaurant_id = b.restaurant_id
       WHERE b.restaurant_id = ? ${oc.sql} AND b.status IN ('paid','partially_refunded') AND b.issued_at >= ? AND b.issued_at < ?`
    )
    .get(restaurantId, ...oc.params, fromIso, toIso) as Record<string, number>;
  const byRate = db
    .prepare(
      `SELECT bl.tax_rate_bps, COALESCE(SUM(bl.taxable_paise),0) AS taxable_paise, COALESCE(SUM(bl.cgst_paise),0) AS cgst_paise,
              COALESCE(SUM(bl.sgst_paise),0) AS sgst_paise, COALESCE(SUM(bl.igst_paise),0) AS igst_paise
       FROM bill_lines bl JOIN bills b ON b.id = bl.bill_id
       WHERE b.restaurant_id = ? ${oc.sql} AND b.status IN ('paid','partially_refunded') AND b.issued_at >= ? AND b.issued_at < ?
       GROUP BY bl.tax_rate_bps ORDER BY bl.tax_rate_bps`
    )
    .all(restaurantId, ...oc.params, fromIso, toIso);
  const byHsn = db
    .prepare(
      `SELECT bl.hsn, bl.tax_rate_bps, COUNT(*) AS lines, COALESCE(SUM(bl.qty),0) AS qty, COALESCE(SUM(bl.taxable_paise),0) AS taxable_paise,
              COALESCE(SUM(bl.cgst_paise + bl.sgst_paise + bl.igst_paise),0) AS tax_paise
       FROM bill_lines bl JOIN bills b ON b.id = bl.bill_id
       WHERE b.restaurant_id = ? ${oc.sql} AND b.status IN ('paid','partially_refunded') AND b.issued_at >= ? AND b.issued_at < ?
       GROUP BY bl.hsn, bl.tax_rate_bps ORDER BY bl.hsn`
    )
    .all(restaurantId, ...oc.params, fromIso, toIso);
  const invoices = db
    .prepare(
      `SELECT b.id, b.bill_number, b.issued_at, b.status, b.customer_name, b.customer_gstin, b.taxable_paise_sum AS taxable_paise, b.cgst_paise, b.sgst_paise, b.igst_paise, b.total_paise
       FROM (SELECT *, (subtotal_paise - discount_paise) AS taxable_paise_sum FROM bills) b
       WHERE b.restaurant_id = ? ${oc.sql} AND b.status IN ('paid','partially_refunded','refunded','void') AND b.issued_at >= ? AND b.issued_at < ?
       ORDER BY b.issued_at ASC`
    )
    .all(restaurantId, ...oc.params, fromIso, toIso);
  const creditNotes = db
    .prepare(
      `SELECT cn.number, cn.amount_paise, cn.reason, cn.created_at, b.bill_number FROM credit_notes cn JOIN bills b ON b.id = cn.bill_id
       WHERE cn.restaurant_id = ? ${oc.sql.replace("b.outlet_id", "cn.outlet_id")} AND cn.created_at >= ? AND cn.created_at < ?`
    )
    .all(restaurantId, ...oc.params, fromIso, toIso);
  const creditDebitNotes = db
    .prepare(
      `SELECT n.note_number AS number, n.type, n.amount_paise, n.tax_paise, n.reason, n.issued_at AS created_at, b.bill_number
       FROM credit_debit_notes n JOIN bills b ON b.id = n.bill_id
       WHERE n.restaurant_id = ? ${oc.sql.replace("b.outlet_id", "n.outlet_id")} AND n.issued_at >= ? AND n.issued_at < ?`
    )
    .all(restaurantId, ...oc.params, fromIso, toIso);
  return {
    range: { from: fromDate, to: toDate },
    summary,
    by_rate: byRate,
    by_hsn: byHsn,
    invoices,
    credit_notes: creditNotes,
    credit_debit_notes: creditDebitNotes,
    b2b_count: (invoices as { customer_gstin: string | null }[]).filter((i) => i.customer_gstin).length,
    b2c_count: (invoices as { customer_gstin: string | null }[]).filter((i) => !i.customer_gstin).length,
  };
}

export function stockReport(db: DB, restaurantId: string) {
  const ingredients = db
    .prepare(`SELECT * FROM ingredients WHERE restaurant_id = ? AND deleted_at IS NULL ORDER BY name ASC`)
    .all(restaurantId) as {
    id: string;
    name: string;
    unit: string;
    stock_qty: number;
    low_stock_threshold: number;
    cost_paise_per_unit: number;
  }[];
  const stockValue = ingredients.reduce((a, i) => a + Math.round(i.stock_qty * i.cost_paise_per_unit), 0);
  const wastage = db
    .prepare(
      `SELECT w.qty, w.reason, w.created_at, i.name, i.unit, i.cost_paise_per_unit FROM wastages w JOIN ingredients i ON i.id = w.ingredient_id WHERE w.restaurant_id = ? ORDER BY w.created_at DESC LIMIT 50`
    )
    .all(restaurantId);
  return {
    ingredients,
    stock_value_paise: stockValue,
    low_stock_count: ingredients.filter((i) => i.low_stock_threshold > 0 && i.stock_qty <= i.low_stock_threshold).length,
    wastage,
  };
}

export function dayCloseReport(db: DB, restaurantId: string, outletId: string, date?: string | null) {
  const sales = salesReport(db, restaurantId, outletId, date, date);
  const expenses = db
    .prepare(
      `SELECT e.*, u.name AS created_by_name FROM expenses e LEFT JOIN users u ON u.id = e.created_by
       WHERE e.restaurant_id = ? AND e.outlet_id = ? AND e.spent_at >= ? AND e.spent_at < ? ORDER BY e.spent_at DESC`
    )
    .all(restaurantId, outletId, resolveRange(date, date).fromIso, resolveRange(date, date).toIso);
  const cashSession = db
    .prepare(`SELECT * FROM cash_sessions WHERE restaurant_id = ? AND outlet_id = ? ORDER BY opened_at DESC LIMIT 1`)
    .get(restaurantId, outletId);
  const settings = getSettingsMap(db, restaurantId, outletId);
  return { date: resolveRange(date, date).fromDate, sales, expenses, cash_session: cashSession, tax_scheme: settings["tax.scheme"] };
}
