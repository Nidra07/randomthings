import { type DB, newId, nowIso, tx } from "@/lib/db";
import { badRequest, conflict, notFound } from "@/lib/errors";
import { nextSequence, writeAudit, notify } from "@/lib/audit";
import { getBoolSetting, getNumberSetting, getSetting } from "@/lib/settings";
import { computeBill, type BillLineInput } from "@/lib/tax";
import {
  type LineInput,
  type OrderRow,
  getOrderDetail,
  resolveLines,
  setOrderStatus,
} from "./orders";
import { recordCustomerPurchase, upsertCustomerByPhone } from "./loyalty";

export function financialYearFor(date: Date): string {
  const y = date.getUTCFullYear();
  const m = date.getUTCMonth() + 1;
  const startYear = m >= 4 ? y : y - 1;
  return `${startYear}-${String((startYear + 1) % 100).padStart(2, "0")}`;
}

export function nextBillNumber(
  db: DB,
  restaurantId: string,
  outletId: string,
  seriesCode: string,
  prefix: string,
  date = new Date()
): { billNumber: string; seriesCode: string; financialYear: string; sequenceNo: number } {
  const fy = financialYearFor(date);
  const row = db
    .prepare(`SELECT * FROM bill_series WHERE outlet_id = ? AND series_code = ? AND financial_year = ?`)
    .get(outletId, seriesCode, fy) as { id: string; next_number: number } | undefined;
  let seq: number;
  if (!row) {
    seq = 1;
    db.prepare(
      `INSERT INTO bill_series (id, restaurant_id, outlet_id, series_code, financial_year, next_number) VALUES (?, ?, ?, ?, ?, 2)`
    ).run(newId(), restaurantId, outletId, seriesCode, fy);
  } else {
    seq = row.next_number;
    db.prepare(`UPDATE bill_series SET next_number = next_number + 1 WHERE id = ?`).run(row.id);
  }
  const billNumber = `${prefix}/${fy}/${String(seq).padStart(4, "0")}`;
  return { billNumber, seriesCode, financialYear: fy, sequenceNo: seq };
}

type BillRow = {
  id: string;
  restaurant_id: string;
  outlet_id: string;
  bill_number: string;
  status: string;
  order_id: string | null;
  table_session_id: string | null;
  subtotal_paise: number;
  discount_paise: number;
  cgst_paise: number;
  sgst_paise: number;
  igst_paise: number;
  round_off_paise: number;
  total_paise: number;
  paid_paise: number;
  customer_name: string;
  customer_phone: string;
  customer_id?: string | null;
  tax_scheme: string;
  notes: string | null;
  issued_at: string;
};

export type CreateBillInput = {
  orderId?: string | null;
  tableSessionId?: string | null;
  lines?: LineInput[];
  discountPaise?: number;
  customerName?: string;
  customerPhone?: string;
  customerGstin?: string | null;
  customerAddress?: string | null;
  placeOfSupply?: string | null;
  notes?: string | null;
  discountReason?: string | null;
  idempotencyKey?: string | null;
  createdBy?: string | null;
  interState?: boolean;
};

type PreparedLine = {
  itemId: string | null;
  name: string;
  hsn: string;
  qty: number;
  pricePaise: number;
  taxRateBps: number;
  modifiers: { name: string; pricePaise: number }[];
};

export type BillDetail = {
  id: string;
  restaurant_id: string;
  outlet_id: string;
  bill_number: string;
  status: string;
  order_id: string | null;
  table_session_id: string | null;
  subtotal_paise: number;
  discount_paise: number;
  cgst_paise: number;
  sgst_paise: number;
  igst_paise: number;
  round_off_paise: number;
  total_paise: number;
  paid_paise: number;
  customer_name: string;
  customer_phone: string;
  tax_scheme: string;
  notes: string | null;
  issued_at: string;
  lines: Record<string, unknown>[];
  payments: Record<string, unknown>[];
  refunds: Record<string, unknown>[];
  credit_notes: Record<string, unknown>[];
  letterhead: Record<string, unknown> | undefined;
  [key: string]: unknown;
};

export function getBillDetail(db: DB, restaurantId: string, billId: string): BillDetail {
  const bill = db
    .prepare(
      `SELECT b.*, o.order_number, o.channel, o.token_number, t.name AS table_name, u.name AS placed_by_name
       FROM bills b
       LEFT JOIN orders o ON o.id = b.order_id
       LEFT JOIN dining_tables t ON t.id = (SELECT table_id FROM table_sessions WHERE id = b.table_session_id)
       LEFT JOIN users u ON u.id = b.placed_by
       WHERE b.id = ? AND b.restaurant_id = ?`
    )
    .get(billId, restaurantId) as Record<string, unknown> | undefined;
  if (!bill) throw notFound("Bill not found");
  const lines = db.prepare(`SELECT * FROM bill_lines WHERE bill_id = ? AND restaurant_id = ?`).all(billId, restaurantId);
  const payments = db.prepare(`SELECT * FROM payments WHERE bill_id = ? AND restaurant_id = ? ORDER BY created_at ASC`).all(billId, restaurantId);
  const refunds = db.prepare(`SELECT * FROM refunds WHERE bill_id = ? AND restaurant_id = ? ORDER BY created_at ASC`).all(billId, restaurantId);
  const creditNotes = db.prepare(`SELECT * FROM credit_notes WHERE bill_id = ? AND restaurant_id = ?`).all(billId, restaurantId);
  const share = db
    .prepare(
      `SELECT r.name AS restaurant_name, r.gstin AS restaurant_gstin, r.address AS restaurant_address, r.fssai,
              r.phone AS restaurant_phone, o.address AS outlet_address, o.city AS outlet_city, o.state_code AS outlet_state_code,
              o.gstin AS outlet_gstin, o.phone AS outlet_phone, o.name AS outlet_name, o.timezone AS outlet_timezone
       FROM restaurants r JOIN outlets o ON o.restaurant_id = r.id WHERE r.id = ? AND o.id = ?`
    )
    .get(restaurantId, (bill as { outlet_id: string }).outlet_id);
  return { ...bill, lines, payments, refunds, credit_notes: creditNotes, letterhead: share } as unknown as BillDetail;
}

export function createBill(db: DB, restaurantId: string, outletId: string, input: CreateBillInput) {
  if (input.idempotencyKey) {
    const existing = db
      .prepare(`SELECT id FROM bills WHERE restaurant_id = ? AND outlet_id = ? AND idempotency_key = ?`)
      .get(restaurantId, outletId, input.idempotencyKey) as { id: string } | undefined;
    if (existing) return getBillDetail(db, restaurantId, existing.id);
  }

  return tx(db, () => {
    let prepared: PreparedLine[] = [];
    let discountTotal = Math.max(0, Math.floor(input.discountPaise ?? 0));
    let sessionId: string | null = input.tableSessionId ?? null;
    let primaryOrder: OrderRow | null = null;
    let sessionOrders: OrderRow[] = [];
    let deliveryFeePaise = 0;

    if (sessionId) {
      const session = db
        .prepare(`SELECT * FROM table_sessions WHERE id = ? AND restaurant_id = ? AND outlet_id = ?`)
        .get(sessionId, restaurantId, outletId) as { id: string; table_id: string; status: string } | undefined;
      if (!session) throw notFound("Table session not found");
      const existingBill = db
        .prepare(`SELECT id FROM bills WHERE table_session_id = ? AND restaurant_id = ? AND status NOT IN ('void','split')`)
        .get(sessionId, restaurantId);
      if (existingBill) throw conflict("This table session is already billed");
      sessionOrders = db
        .prepare(`SELECT * FROM orders WHERE table_session_id = ? AND restaurant_id = ? AND status NOT IN ('cancelled','rejected') ORDER BY placed_at ASC`)
        .all(sessionId, restaurantId) as OrderRow[];
      if (sessionOrders.length === 0) throw badRequest("No open orders for this table session");
      primaryOrder = sessionOrders[0];
      for (const o of sessionOrders) {
        const lines = db
          .prepare(`SELECT * FROM order_lines WHERE order_id = ? AND restaurant_id = ? AND status != 'cancelled' ORDER BY created_at ASC`)
          .all(o.id, restaurantId) as {
          item_id: string | null;
          name: string;
          hsn: string;
          qty: number;
          price_paise: number;
          tax_rate_bps: number;
          modifiers_json: string;
        }[];
        prepared.push(
          ...lines.map((l) => ({
            itemId: l.item_id,
            name: l.name,
            hsn: l.hsn,
            qty: l.qty,
            pricePaise: l.price_paise,
            taxRateBps: l.tax_rate_bps,
            modifiers: safeJson(l.modifiers_json, []),
          }))
        );
        discountTotal += o.discount_paise;
        deliveryFeePaise += o.delivery_fee_paise;
      }
    } else if (input.orderId) {
      const order = db
        .prepare(`SELECT * FROM orders WHERE id = ? AND restaurant_id = ? AND outlet_id = ? AND deleted_at IS NULL`)
        .get(input.orderId, restaurantId, outletId) as OrderRow | undefined;
      if (!order) throw notFound("Order not found");
      if (["cancelled", "rejected"].includes(order.status)) throw conflict("Order is cancelled");
      const existingBill = db
        .prepare(`SELECT id FROM bills WHERE order_id = ? AND restaurant_id = ? AND status NOT IN ('void','split')`)
        .get(order.id, restaurantId);
      if (existingBill) throw conflict("Order is already billed");
      primaryOrder = order;
      const lines = db
        .prepare(`SELECT * FROM order_lines WHERE order_id = ? AND restaurant_id = ? AND status != 'cancelled' ORDER BY created_at ASC`)
        .all(order.id, restaurantId) as {
        item_id: string | null;
        name: string;
        hsn: string;
        qty: number;
        price_paise: number;
        tax_rate_bps: number;
        modifiers_json: string;
      }[];
      if (lines.length === 0) throw badRequest("Order has no billable items");
      prepared = lines.map((l) => ({
        itemId: l.item_id,
        name: l.name,
        hsn: l.hsn,
        qty: l.qty,
        pricePaise: l.price_paise,
        taxRateBps: l.tax_rate_bps,
        modifiers: safeJson(l.modifiers_json, []),
      }));
      discountTotal += order.discount_paise;
      deliveryFeePaise = order.delivery_fee_paise;
    } else {
      if (!input.lines || input.lines.length === 0) throw badRequest("Bill needs orderId, tableSessionId or lines");
      const resolved = resolveLines(db, restaurantId, outletId, input.lines, { allowCustom: true });
      prepared = resolved.map((l) => ({
        itemId: l.itemId,
        name: l.variantName ? `${l.name} (${l.variantName})` : l.name,
        hsn: l.hsn,
        qty: l.qty,
        pricePaise: l.pricePaise,
        taxRateBps: l.taxRateBps,
        modifiers: l.modifiers,
      }));
    }

    if (deliveryFeePaise > 0) {
      prepared.push({
        itemId: null,
        name: "Delivery fee",
        hsn: "996819",
        qty: 1,
        pricePaise: deliveryFeePaise,
        taxRateBps: 0,
        modifiers: [],
      });
    }

    const schemeRaw = getSetting(db, restaurantId, outletId, "tax.scheme", "regular");
    const scheme = schemeRaw === "composition" ? "composition" : "regular";
    const inclusive = getBoolSetting(db, restaurantId, outletId, "tax.prices_include_tax", true);
    const roundOff = getBoolSetting(db, restaurantId, outletId, "billing.round_off", true);
    const outlet = db.prepare(`SELECT state_code FROM outlets WHERE id = ?`).get(outletId) as { state_code: string } | undefined;
    let interState = input.interState ?? false;
    const pos = (input.placeOfSupply || "").trim().toUpperCase();
    if (input.interState === true && !pos) throw badRequest("placeOfSupply is required for inter-state bills");
    if (pos && !/^([0-9]{2}|[A-Z]{2})$/.test(pos)) throw badRequest("Invalid placeOfSupply code");
    if (input.customerGstin && !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/.test(input.customerGstin.trim().toUpperCase())) {
      throw badRequest("Invalid GSTIN format");
    }
    if (pos && outlet?.state_code && pos !== outlet.state_code.toUpperCase()) interState = true;
    if (input.customerGstin && /^\d{2}/.test(input.customerGstin) && outlet?.state_code && input.customerGstin.slice(0, 2) !== outlet.state_code) {
      interState = true;
    }

    const billInputs: BillLineInput[] = prepared.map((l) => ({
      pricePaise: l.pricePaise,
      qty: l.qty,
      taxRateBps: l.taxRateBps,
      hsn: l.hsn,
    }));
    const computed = computeBill(billInputs, {
      discountPaise: discountTotal,
      interState,
      inclusive,
      scheme,
      roundOff,
    });

    const prefix = getSetting(db, restaurantId, outletId, "billing.invoice_prefix", "INV") || "INV";
    const num = nextBillNumber(db, restaurantId, outletId, "INV", prefix);
    const billId = newId();
    const ts = nowIso();
    const customerName = (input.customerName || primaryOrder?.customer_name || "").trim();
    const customerPhone = (input.customerPhone || primaryOrder?.customer_phone || "").trim();

    db.prepare(
      `INSERT INTO bills (id, restaurant_id, outlet_id, bill_number, series_code, financial_year, sequence_no, order_id, table_session_id,
        status, subtotal_paise, discount_paise, cgst_paise, sgst_paise, igst_paise, round_off_paise, total_paise, paid_paise,
        customer_name, customer_phone, customer_gstin, customer_address, place_of_supply, tax_scheme, notes, discount_reason,
        placed_by, issued_at, idempotency_key, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'unpaid', ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      billId,
      restaurantId,
      outletId,
      num.billNumber,
      num.seriesCode,
      num.financialYear,
      num.sequenceNo,
      primaryOrder?.id ?? null,
      sessionId,
      computed.subtotalPaise,
      computed.discountPaise,
      computed.cgstPaise,
      computed.sgstPaise,
      computed.igstPaise,
      computed.roundOffPaise,
      computed.totalPaise,
      customerName,
      customerPhone,
      input.customerGstin || null,
      input.customerAddress || primaryOrder?.delivery_address || null,
      pos || outlet?.state_code || null,
      scheme,
      input.notes ?? null,
      input.discountReason ?? null,
      input.createdBy ?? null,
      ts,
      input.idempotencyKey ?? null,
      ts,
      ts
    );

    prepared.forEach((l, i) => {
      const c = computed.lines[i];
      db.prepare(
        `INSERT INTO bill_lines (id, restaurant_id, bill_id, item_id, name, hsn, qty, unit_price_paise, gross_paise, discount_paise,
          taxable_paise, tax_rate_bps, cgst_paise, sgst_paise, igst_paise, total_paise, modifiers_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        newId(),
        restaurantId,
        billId,
        l.itemId,
        l.name,
        l.hsn,
        l.qty,
        l.pricePaise,
        c.grossPaise,
        c.discountPaise,
        c.taxablePaise,
        c.taxRateBps,
        c.cgstPaise,
        c.sgstPaise,
        c.igstPaise,
        c.totalPaise,
        JSON.stringify(l.modifiers)
      );
    });

    if (sessionId) {
      db.prepare(`UPDATE table_sessions SET status = 'billed' WHERE id = ? AND restaurant_id = ?`).run(sessionId, restaurantId);
    }
    if (primaryOrder) {
      if (input.discountPaise && input.discountPaise > 0 && primaryOrder.coupon_code) {
        db.prepare(`UPDATE coupon_redemptions SET bill_id = ? WHERE order_id = ? AND restaurant_id = ? AND bill_id IS NULL`).run(
          billId,
          primaryOrder.id,
          restaurantId
        );
      }
    }

    writeAudit(db, {
      restaurantId,
      outletId,
      actorUserId: input.createdBy,
      action: "billing.bill_created",
      entityType: "bill",
      entityId: billId,
      after: {
        billNumber: num.billNumber,
        totalPaise: computed.totalPaise,
        discountPaise: computed.discountPaise,
        taxPaise: computed.taxPaise,
      },
      reason: input.discountReason ?? null,
    });
    return getBillDetail(db, restaurantId, billId);
  });
}

function safeJson<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function settleBillAfterPayment(
  db: DB,
  restaurantId: string,
  outletId: string,
  bill: BillRow,
  opts: { userId?: string | null; role?: string }
): void {
  const paidRow = db
    .prepare(`SELECT COALESCE(SUM(amount_paise), 0) AS paid FROM payments WHERE bill_id = ? AND restaurant_id = ? AND status = 'success'`)
    .get(bill.id, restaurantId) as { paid: number };
  const paid = paidRow.paid;
  const isPaid = paid >= bill.total_paise;
  db.prepare(`UPDATE bills SET paid_paise = ?, status = CASE WHEN ? = 1 THEN 'paid' ELSE status END, updated_at = ? WHERE id = ? AND restaurant_id = ?`).run(
    paid,
    isPaid ? 1 : 0,
    nowIso(),
    bill.id,
    restaurantId
  );
  if (!isPaid) return;

  // Find linked orders
  let orders: OrderRow[] = [];
  if (bill.table_session_id) {
    orders = db
      .prepare(`SELECT * FROM orders WHERE table_session_id = ? AND restaurant_id = ? AND status NOT IN ('cancelled','rejected','completed')`)
      .all(bill.table_session_id, restaurantId) as OrderRow[];
  } else if (bill.order_id) {
    orders = db
      .prepare(`SELECT * FROM orders WHERE id = ? AND restaurant_id = ? AND status NOT IN ('cancelled','rejected','completed')`)
      .all(bill.order_id, restaurantId) as OrderRow[];
  }
  for (const o of orders) {
    try {
      if (["placed", "pending_approval"].includes(o.status)) {
        setOrderStatus(db, restaurantId, outletId, o.id, "accepted", { userId: opts.userId, role: opts.role });
      }
      setOrderStatus(db, restaurantId, outletId, o.id, "completed", { userId: opts.userId, role: opts.role });
    } catch {
      // status might be mid-flow; still try completing directly
      try {
        db.prepare(`UPDATE orders SET status = 'completed', completed_at = COALESCE(completed_at, ?), updated_at = ? WHERE id = ? AND restaurant_id = ?`).run(
          nowIso(),
          nowIso(),
          o.id,
          restaurantId
        );
        if (bill.table_session_id) {
          const open = db
            .prepare(`SELECT COUNT(*) AS c FROM orders WHERE table_session_id = ? AND restaurant_id = ? AND status NOT IN ('completed','cancelled','rejected')`)
            .get(bill.table_session_id, restaurantId) as { c: number };
          if (open.c === 0) {
            db.prepare(`UPDATE table_sessions SET status = 'closed', closed_at = ? WHERE id = ?`).run(nowIso(), bill.table_session_id);
            db.prepare(`UPDATE dining_tables SET status = 'free', updated_at = ? WHERE id = (SELECT table_id FROM table_sessions WHERE id = ?)`).run(
              nowIso(),
              bill.table_session_id
            );
          }
        }
      } catch {
        // ignore
      }
    }
  }
  // Standalone bill loyalty award
  if (!bill.order_id && !bill.table_session_id && bill.customer_phone) {
    try {
      const customer = upsertCustomerByPhone(db, restaurantId, { phone: bill.customer_phone, name: bill.customer_name });
      recordCustomerPurchase(db, {
        restaurantId,
        outletId,
        customerId: customer.id,
        amountPaise: bill.total_paise,
        billId: bill.id,
        userId: opts.userId,
        withinTx: true,
      });
    } catch {
      // invalid phone; skip loyalty
    }
  }
}

export function recordPaymentForBill(
  db: DB,
  restaurantId: string,
  outletId: string,
  billId: string,
  input: {
    method: "cash" | "upi" | "card" | "online" | "wallet" | "deposit";
    amountPaise: number;
    gateway?: string | null;
    gatewayRef?: string | null;
    upiUri?: string | null;
    status?: "success" | "pending";
    idempotencyKey?: string | null;
    receivedBy?: string | null;
    role?: string;
  }
) {
  if (!["cash", "upi", "card", "online", "wallet", "deposit"].includes(input.method)) throw badRequest("Invalid payment method");
  const amount = Math.floor(Number(input.amountPaise));
  if (!Number.isFinite(amount) || amount <= 0) throw badRequest("Payment amount must be positive");
  if (input.idempotencyKey) {
    const existing = db
      .prepare(`SELECT bill_id FROM payments WHERE restaurant_id = ? AND idempotency_key = ?`)
      .get(restaurantId, input.idempotencyKey) as { bill_id: string | null } | undefined;
    if (existing?.bill_id) return getBillDetail(db, restaurantId, existing.bill_id);
  }

  return tx(db, () => {
    const bill = db
      .prepare(`SELECT * FROM bills WHERE id = ? AND restaurant_id = ? AND outlet_id = ?`)
      .get(billId, restaurantId, outletId) as BillRow | undefined;
    if (!bill) throw notFound("Bill not found");
    if (bill.status === "void") throw conflict("Cannot pay a voided bill");
    if (bill.status === "paid") throw conflict("Bill is already paid");
    const due = bill.total_paise - bill.paid_paise;
    if (amount > due) throw badRequest(`Payment exceeds balance due (${due} paise)`);
    const status = input.status === "pending" ? "pending" : "success";
    const paymentId = newId();
    const ts = nowIso();
    db.prepare(
      `INSERT INTO payments (id, restaurant_id, outlet_id, bill_id, method, amount_paise, status, gateway, gateway_ref, upi_uri, idempotency_key, received_by, created_at, completed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      paymentId,
      restaurantId,
      outletId,
      billId,
      input.method,
      amount,
      status,
      input.gateway ?? null,
      input.gatewayRef ?? null,
      input.upiUri ?? null,
      input.idempotencyKey ?? null,
      input.receivedBy ?? null,
      ts,
      status === "success" ? ts : null
    );
    writeAudit(db, {
      restaurantId,
      outletId,
      actorUserId: input.receivedBy,
      actorRole: input.role,
      action: "payment.recorded",
      entityType: "bill",
      entityId: billId,
      after: { paymentId, method: input.method, amountPaise: amount, status },
    });
    if (status === "success") {
      settleBillAfterPayment(db, restaurantId, outletId, bill, { userId: input.receivedBy, role: input.role });
    }
    return getBillDetail(db, restaurantId, billId);
  });
}

export function createUpiIntent(
  db: DB,
  restaurantId: string,
  outletId: string,
  billId: string,
  userId: string | null
): { paymentId: string; upiUri: string; amountPaise: number } {
  const bill = db
    .prepare(`SELECT * FROM bills WHERE id = ? AND restaurant_id = ? AND outlet_id = ?`)
    .get(billId, restaurantId, outletId) as BillRow | undefined;
  if (!bill) throw notFound("Bill not found");
  if (bill.status !== "unpaid") throw conflict("Bill is not awaiting payment");
  const due = bill.total_paise - bill.paid_paise;
  const vpa = getSetting(db, restaurantId, outletId, "payments.upi_vpa", "") || "restaurant@upi";
  const merchant = getSetting(db, restaurantId, outletId, "payments.upi_merchant_name", "") || "Restaurant";
  const paymentId = newId();
  const tr = paymentId.replace(/-/g, "").slice(0, 18);
  const params = new URLSearchParams({
    pa: vpa,
    pn: merchant,
    am: (due / 100).toFixed(2),
    cu: "INR",
    tn: `Bill ${bill.bill_number}`,
    tr,
  });
  const upiUri = `upi://pay?${params.toString()}`;
  const ts = nowIso();
  db.prepare(
    `INSERT INTO payments (id, restaurant_id, outlet_id, bill_id, method, amount_paise, status, gateway, gateway_ref, upi_uri, received_by, created_at)
     VALUES (?, ?, ?, ?, 'upi', ?, 'pending', 'upi_qr', ?, ?, ?, ?)`
  ).run(paymentId, restaurantId, outletId, billId, due, tr, upiUri, userId, ts);
  return { paymentId, upiUri, amountPaise: due };
}

export function confirmPendingPayment(
  db: DB,
  restaurantId: string,
  outletId: string,
  paymentId: string,
  opts: { gatewayRef?: string | null; userId?: string | null } = {}
) {
  return tx(db, () => {
    const payment = db
      .prepare(`SELECT * FROM payments WHERE id = ? AND restaurant_id = ? AND outlet_id = ?`)
      .get(paymentId, restaurantId, outletId) as
      | { id: string; bill_id: string | null; status: string; amount_paise: number }
      | undefined;
    if (!payment) throw notFound("Payment not found");
    if (payment.status === "success") return payment.bill_id ? getBillDetail(db, restaurantId, payment.bill_id) : { ok: true };
    if (payment.status !== "pending") throw conflict(`Payment is ${payment.status}`);
    if (!payment.bill_id) throw badRequest("Payment is not linked to a bill");
    const bill = db
      .prepare(`SELECT * FROM bills WHERE id = ? AND restaurant_id = ?`)
      .get(payment.bill_id, restaurantId) as BillRow | undefined;
    if (!bill) throw notFound("Bill not found");
    if (bill.status === "void") throw conflict("Bill was voided");
    if (bill.paid_paise + payment.amount_paise > bill.total_paise) throw conflict("Payment exceeds bill total");
    db.prepare(`UPDATE payments SET status = 'success', completed_at = ?, gateway_ref = COALESCE(?, gateway_ref) WHERE id = ?`).run(
      nowIso(),
      opts.gatewayRef ?? null,
      paymentId
    );
    writeAudit(db, {
      restaurantId,
      outletId,
      actorUserId: opts.userId,
      action: "payment.confirmed",
      entityType: "payment",
      entityId: paymentId,
      after: { billId: bill.id, amountPaise: payment.amount_paise },
    });
    settleBillAfterPayment(db, restaurantId, outletId, bill, { userId: opts.userId });
    return getBillDetail(db, restaurantId, bill.id);
  });
}

export function refundBill(
  db: DB,
  restaurantId: string,
  outletId: string,
  billId: string,
  input: { amountPaise: number; reason: string; method?: string; userId?: string | null; role?: string }
) {
  const amount = Math.floor(Number(input.amountPaise));
  if (!Number.isFinite(amount) || amount <= 0) throw badRequest("Refund amount must be positive");
  if (!input.reason?.trim()) throw badRequest("Refund reason is required");
  return tx(db, () => {
    const bill = db
      .prepare(`SELECT * FROM bills WHERE id = ? AND restaurant_id = ? AND outlet_id = ?`)
      .get(billId, restaurantId, outletId) as BillRow | undefined;
    if (!bill) throw notFound("Bill not found");
    if (bill.status === "void") throw conflict("Cannot refund a voided bill");
    const refunded = db
      .prepare(`SELECT COALESCE(SUM(amount_paise), 0) AS total FROM refunds WHERE bill_id = ? AND restaurant_id = ?`)
      .get(billId, restaurantId) as { total: number };
    const refundable = bill.paid_paise - refunded.total;
    if (amount > refundable) throw badRequest(`Refund exceeds refundable amount (${refundable} paise)`);
    const ts = nowIso();
    const refundId = newId();
    const payment = db
      .prepare(`SELECT id FROM payments WHERE bill_id = ? AND restaurant_id = ? AND status = 'success' ORDER BY created_at DESC LIMIT 1`)
      .get(billId, restaurantId) as { id: string } | undefined;
    db.prepare(
      `INSERT INTO refunds (id, restaurant_id, outlet_id, bill_id, payment_id, amount_paise, reason, method, status, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'completed', ?, ?)`
    ).run(refundId, restaurantId, outletId, billId, payment?.id ?? null, amount, input.reason.trim(), input.method || "original", input.userId ?? null, ts);
    const seq = nextSequence(db, restaurantId, outletId, `credit_note:${financialYearFor(new Date())}`);
    const cnNumber = `CN/${financialYearFor(new Date())}/${String(seq).padStart(4, "0")}`;
    db.prepare(
      `INSERT INTO credit_notes (id, restaurant_id, outlet_id, bill_id, number, amount_paise, reason, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(newId(), restaurantId, outletId, billId, cnNumber, amount, input.reason.trim(), input.userId ?? null, ts);
    db.prepare(
      `INSERT INTO credit_debit_notes (id, restaurant_id, outlet_id, bill_id, note_number, type, amount_paise, tax_paise, reason, status, issued_by, issued_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'credit', ?, 0, ?, 'issued', ?, ?, ?, ?)`
    ).run(newId(), restaurantId, outletId, billId, cnNumber, amount, input.reason.trim(), input.userId ?? null, ts, ts, ts);
    const totalRefunded = refunded.total + amount;
    const newStatus = totalRefunded >= bill.paid_paise ? "refunded" : "partially_refunded";
    db.prepare(`UPDATE bills SET status = ?, updated_at = ? WHERE id = ? AND restaurant_id = ?`).run(newStatus, ts, billId, restaurantId);
    writeAudit(db, {
      restaurantId,
      outletId,
      actorUserId: input.userId,
      actorRole: input.role,
      action: "billing.refund",
      entityType: "bill",
      entityId: billId,
      before: { status: bill.status, paidPaise: bill.paid_paise },
      after: { status: newStatus, refundPaise: amount, creditNote: cnNumber },
      reason: input.reason,
    });
    notify(db, {
      restaurantId,
      outletId,
      type: "refund",
      title: `Refund of ${(amount / 100).toFixed(2)} on ${bill.bill_number}`,
      body: input.reason,
    });
    return { refundId, creditNoteNumber: cnNumber, bill: getBillDetail(db, restaurantId, billId) };
  });
}

export function voidBill(
  db: DB,
  restaurantId: string,
  outletId: string,
  billId: string,
  input: { reason: string; userId?: string | null; role?: string }
) {
  if (!input.reason?.trim()) throw badRequest("Void reason is required");
  return tx(db, () => {
    const bill = db
      .prepare(`SELECT * FROM bills WHERE id = ? AND restaurant_id = ? AND outlet_id = ?`)
      .get(billId, restaurantId, outletId) as BillRow | undefined;
    if (!bill) throw notFound("Bill not found");
    if (bill.status === "void") throw conflict("Bill is already void");
    if (bill.status === "paid" && bill.paid_paise > 0) throw conflict("Paid bill must be refunded, not voided");
    const ts = nowIso();
    db.prepare(`UPDATE bills SET status = 'void', voided_at = ?, void_reason = ?, updated_at = ? WHERE id = ? AND restaurant_id = ?`).run(
      ts,
      input.reason.trim(),
      ts,
      billId,
      restaurantId
    );
    writeAudit(db, {
      restaurantId,
      outletId,
      actorUserId: input.userId,
      actorRole: input.role,
      action: "billing.void",
      entityType: "bill",
      entityId: billId,
      before: { status: bill.status, totalPaise: bill.total_paise },
      after: { status: "void" },
      reason: input.reason.trim(),
    });
    return getBillDetail(db, restaurantId, billId);
  });
}

export function splitBill(
  db: DB,
  restaurantId: string,
  outletId: string,
  billId: string,
  input: { splits: { lineIds: { lineId: string; qty: number }[]; customerName?: string }[]; userId?: string | null; role?: string }
) {
  if (!input.splits || input.splits.length < 2) throw badRequest("Split needs at least two parts");
  return tx(db, () => {
    const bill = db
      .prepare(`SELECT * FROM bills WHERE id = ? AND restaurant_id = ? AND outlet_id = ?`)
      .get(billId, restaurantId, outletId) as BillRow | undefined;
    if (!bill) throw notFound("Bill not found");
    if (bill.status !== "unpaid") throw conflict("Only unpaid bills can be split");
    const lines = db.prepare(`SELECT * FROM bill_lines WHERE bill_id = ? AND restaurant_id = ?`).all(billId, restaurantId) as {
      id: string;
      item_id: string | null;
      name: string;
      hsn: string;
      qty: number;
      unit_price_paise: number;
      tax_rate_bps: number;
      modifiers_json: string;
    }[];
    const remaining = new Map(lines.map((l) => [l.id, l.qty]));
    const used = new Map<string, number>();
    const selected: { splitIdx: number; line: (typeof lines)[number]; qty: number }[] = [];
    input.splits.forEach((split, splitIdx) => {
      for (const item of split.lineIds) {
        const line = lines.find((l) => l.id === item.lineId);
        if (!line) throw badRequest("Unknown bill line in split");
        const qty = Math.floor(Number(item.qty));
        if (!Number.isFinite(qty) || qty <= 0) throw badRequest("Split quantity must be positive");
        const already = used.get(line.id) ?? 0;
        if (already + qty > line.qty) throw badRequest(`${line.name} is split more than its quantity`);
        used.set(line.id, already + qty);
        selected.push({ splitIdx, line, qty });
      }
    });
    const totalQtyUsed = [...used.entries()].reduce((a, [, q]) => a + q, 0);
    if (totalQtyUsed < lines.reduce((a, l) => a + l.qty, 0)) {
      throw badRequest("Splits must cover every item on the bill");
    }

    const scheme = bill.tax_scheme === "composition" ? "composition" : "regular";
    const inclusive = getBoolSetting(db, restaurantId, outletId, "tax.prices_include_tax", true);
    const roundOff = getBoolSetting(db, restaurantId, outletId, "billing.round_off", true);
    const interState = bill.igst_paise > 0;
    const prefix = getSetting(db, restaurantId, outletId, "billing.invoice_prefix", "INV") || "INV";
    const totalGross = lines.reduce((a, l) => a + l.qty * l.unit_price_paise, 0);
    const ts = nowIso();
    const createdBills: string[] = [];

    for (let s = 0; s < input.splits.length; s++) {
      const items = selected.filter((x) => x.splitIdx === s);
      if (items.length === 0) throw badRequest("Each split needs at least one item");
      const shareGross = items.reduce((a, x) => a + x.qty * x.line.unit_price_paise, 0);
      const shareDiscount = Math.min(Math.round((bill.discount_paise * shareGross) / Math.max(totalGross, 1)), shareGross);
      const computed = computeBill(
        items.map((x) => ({ pricePaise: x.line.unit_price_paise, qty: x.qty, taxRateBps: x.line.tax_rate_bps, hsn: x.line.hsn })),
        { discountPaise: shareDiscount, interState, inclusive, scheme, roundOff }
      );
      const num = nextBillNumber(db, restaurantId, outletId, "INV", prefix);
      const newBillId = newId();
      db.prepare(
        `INSERT INTO bills (id, restaurant_id, outlet_id, bill_number, series_code, financial_year, sequence_no, order_id, table_session_id,
          status, subtotal_paise, discount_paise, cgst_paise, sgst_paise, igst_paise, round_off_paise, total_paise, paid_paise,
          customer_name, customer_phone, customer_gstin, customer_address, place_of_supply, tax_scheme, notes, placed_by, issued_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'unpaid', ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        newBillId,
        restaurantId,
        outletId,
        num.billNumber,
        num.seriesCode,
        num.financialYear,
        num.sequenceNo,
        bill.order_id,
        bill.table_session_id,
        computed.subtotalPaise,
        computed.discountPaise,
        computed.cgstPaise,
        computed.sgstPaise,
        computed.igstPaise,
        computed.roundOffPaise,
        computed.totalPaise,
        input.splits[s].customerName || bill.customer_name,
        bill.customer_phone,
        null,
        null,
        null,
        scheme,
        `Split part ${s + 1} of ${bill.bill_number}`,
        input.userId ?? null,
        ts,
        ts,
        ts
      );
      items.forEach((x, i) => {
        const c = computed.lines[i];
        db.prepare(
          `INSERT INTO bill_lines (id, restaurant_id, bill_id, item_id, name, hsn, qty, unit_price_paise, gross_paise, discount_paise,
            taxable_paise, tax_rate_bps, cgst_paise, sgst_paise, igst_paise, total_paise, modifiers_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          newId(),
          restaurantId,
          newBillId,
          x.line.item_id,
          x.line.name,
          x.line.hsn,
          x.qty,
          x.line.unit_price_paise,
          c.grossPaise,
          c.discountPaise,
          c.taxablePaise,
          c.taxRateBps,
          c.cgstPaise,
          c.sgstPaise,
          c.igstPaise,
          c.totalPaise,
          x.line.modifiers_json
        );
      });
      createdBills.push(newBillId);
    }
    db.prepare(`UPDATE bills SET status = 'split', updated_at = ? WHERE id = ? AND restaurant_id = ?`).run(ts, billId, restaurantId);
    writeAudit(db, {
      restaurantId,
      outletId,
      actorUserId: input.userId,
      actorRole: input.role,
      action: "billing.split",
      entityType: "bill",
      entityId: billId,
      before: { totalPaise: bill.total_paise },
      after: { parts: createdBills.length, billIds: createdBills },
    });
    return { originalBillId: billId, bills: createdBills.map((id) => getBillDetail(db, restaurantId, id)) };
  });
}

export function openCashSession(db: DB, restaurantId: string, outletId: string, userId: string | null, openingFloatPaise: number) {
  const existing = db
    .prepare(`SELECT id FROM cash_sessions WHERE restaurant_id = ? AND outlet_id = ? AND status = 'open'`)
    .get(restaurantId, outletId);
  if (existing) throw conflict("A cash session is already open");
  const id = newId();
  db.prepare(
    `INSERT INTO cash_sessions (id, restaurant_id, outlet_id, opened_by, opening_float_paise, status, opened_at) VALUES (?, ?, ?, ?, ?, 'open', ?)`
  ).run(id, restaurantId, outletId, userId, Math.max(0, Math.floor(openingFloatPaise || 0)), nowIso());
  writeAudit(db, {
    restaurantId,
    outletId,
    actorUserId: userId,
    action: "cash.session_opened",
    entityType: "cash_session",
    entityId: id,
    after: { openingFloatPaise },
  });
  return db.prepare(`SELECT * FROM cash_sessions WHERE id = ?`).get(id);
}

export function cashSessionSummary(db: DB, restaurantId: string, sessionId: string) {
  const session = db
    .prepare(`SELECT * FROM cash_sessions WHERE id = ? AND restaurant_id = ?`)
    .get(sessionId, restaurantId) as
    | { id: string; outlet_id: string; opened_at: string; closed_at: string | null; opening_float_paise: number; status: string }
    | undefined;
  if (!session) throw notFound("Cash session not found");
  const end = session.closed_at || nowIso();
  const cashSales = db
    .prepare(
      `SELECT COALESCE(SUM(amount_paise), 0) AS total FROM payments WHERE restaurant_id = ? AND outlet_id = ? AND method = 'cash' AND status = 'success' AND created_at >= ? AND created_at <= ?`
    )
    .get(restaurantId, session.outlet_id, session.opened_at, end) as { total: number };
  const cashRefunds = db
    .prepare(
      `SELECT COALESCE(SUM(amount_paise), 0) AS total FROM refunds WHERE restaurant_id = ? AND outlet_id = ? AND method IN ('cash','original') AND created_at >= ? AND created_at <= ?`
    )
    .get(restaurantId, session.outlet_id, session.opened_at, end) as { total: number };
  const cashExpenses = db
    .prepare(`SELECT COALESCE(SUM(amount_paise), 0) AS total FROM expenses WHERE restaurant_id = ? AND outlet_id = ? AND paid_from = 'cash' AND cash_session_id = ?`)
    .get(restaurantId, session.outlet_id, sessionId) as { total: number };
  const expected = session.opening_float_paise + cashSales.total - cashRefunds.total - cashExpenses.total;
  return { ...session, cash_sales_paise: cashSales.total, cash_refunds_paise: cashRefunds.total, cash_expenses_paise: cashExpenses.total, expected_cash_paise: expected };
}

export function closeCashSession(
  db: DB,
  restaurantId: string,
  outletId: string,
  sessionId: string,
  input: { countedCashPaise: number; notes?: string; userId?: string | null }
) {
  return tx(db, () => {
    const summary = cashSessionSummary(db, restaurantId, sessionId);
    if (summary.status !== "open") throw conflict("Cash session is already closed");
    const counted = Math.max(0, Math.floor(input.countedCashPaise));
    const variance = counted - summary.expected_cash_paise;
    db.prepare(
      `UPDATE cash_sessions SET status = 'closed', closed_at = ?, expected_cash_paise = ?, counted_cash_paise = ?, variance_paise = ?, notes = ? WHERE id = ? AND restaurant_id = ?`
    ).run(nowIso(), summary.expected_cash_paise, counted, variance, input.notes ?? null, sessionId, restaurantId);
    writeAudit(db, {
      restaurantId,
      outletId,
      actorUserId: input.userId,
      action: "cash.session_closed",
      entityType: "cash_session",
      entityId: sessionId,
      after: { expectedPaise: summary.expected_cash_paise, countedPaise: counted, variancePaise: variance },
      reason: input.notes,
    });
    return cashSessionSummary(db, restaurantId, sessionId);
  });
}
