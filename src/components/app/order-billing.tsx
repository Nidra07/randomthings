"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Button, Notice, Sheet, StatusPill, cx, formatPaise, formatTime } from "@/components/ui";
import { ApiError, api, messageFor } from "@/lib/client";

type BillLine = {
  id: string;
  name: string;
  hsn?: string;
  qty: number;
  unit_price_paise: number;
  gross_paise?: number;
  discount_paise?: number;
  tax_rate_bps?: number;
  cgst_paise?: number;
  sgst_paise?: number;
  igst_paise?: number;
  line_total_paise?: number;
};

type BillPayment = {
  id: string;
  method: string;
  amount_paise: number;
  status: string;
  gateway_ref?: string | null;
  created_at: string;
};

type BillDetail = {
  id: string;
  bill_number: string;
  status: string;
  subtotal_paise: number;
  discount_paise: number;
  cgst_paise: number;
  sgst_paise: number;
  igst_paise: number;
  round_off_paise: number;
  total_paise: number;
  paid_paise: number;
  customer_name: string;
  customer_gstin: string | null;
  discount_reason: string | null;
  issued_at: string;
  lines: BillLine[];
  payments: BillPayment[];
  letterhead?: {
    restaurant_name?: string;
    restaurant_gstin?: string | null;
    restaurant_address?: string | null;
    outlet_name?: string;
    outlet_address?: string | null;
    outlet_city?: string | null;
  };
};

type BillSummary = { id: string; bill_number: string; status: string; total_paise: number; paid_paise?: number };

type Props = {
  orderId: string;
  orderStatus: string;
  orderSubtotalPaise: number;
  bills: BillSummary[];
  mayBill: boolean;
  maySettle: boolean;
  maySplit: boolean;
  mayDiscount: boolean;
  onChanged: () => void;
};

const METHODS: { key: string; label: string }[] = [
  { key: "cash", label: "Cash" },
  { key: "upi", label: "UPI" },
  { key: "card", label: "Card" },
  { key: "online", label: "Online" },
];

function rupeesToPaise(value: string): number | null {
  const cleaned = value.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  return Math.round(Number(cleaned) * 100);
}

function lineTotal(line: BillLine): number {
  return line.line_total_paise ?? Math.round(line.unit_price_paise * line.qty);
}

function pinError(err: unknown): boolean {
  return err instanceof ApiError && err.code === "manager_pin_required";
}

export function OrderBilling({
  orderId,
  orderStatus,
  orderSubtotalPaise,
  bills,
  mayBill,
  maySettle,
  maySplit,
  mayDiscount,
  onChanged,
}: Props) {
  const [bill, setBill] = useState<BillDetail | null>(null);
  const [loadingBill, setLoadingBill] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: "success" | "error" | "info"; text: string } | null>(null);

  const [billSheetOpen, setBillSheetOpen] = useState(false);
  const [discountMode, setDiscountMode] = useState<"percent" | "flat">("percent");
  const [discountValue, setDiscountValue] = useState("");
  const [discountReason, setDiscountReason] = useState("");
  const [billError, setBillError] = useState<string | null>(null);
  const [billPin, setBillPin] = useState("");
  const [billPinNeeded, setBillPinNeeded] = useState(false);

  const [payOpen, setPayOpen] = useState(false);
  const [payMethod, setPayMethod] = useState("cash");
  const [payAmount, setPayAmount] = useState("");
  const [payRef, setPayRef] = useState("");
  const [payError, setPayError] = useState<string | null>(null);
  const [payPin, setPayPin] = useState("");
  const [payPinNeeded, setPayPinNeeded] = useState(false);

  const [splitOpen, setSplitOpen] = useState(false);
  const [splitLineIds, setSplitLineIds] = useState<string[]>([]);
  const [splitName, setSplitName] = useState("");
  const [splitError, setSplitError] = useState<string | null>(null);

  const [receiptOpen, setReceiptOpen] = useState(false);
  const [printing, setPrinting] = useState(false);

  const primary = bills[0] ?? null;
  const others = bills.slice(1);
  const canStartBill = mayBill && !primary && ["ready", "served", "completed"].includes(orderStatus);

  const loadBill = useCallback(async () => {
    if (!primary) {
      setBill(null);
      return;
    }
    setLoadingBill(true);
    try {
      const detail = await api<BillDetail>(`/bills/${primary.id}`);
      setBill(detail);
    } catch (err) {
      setNotice({ kind: "error", text: messageFor(err) });
    } finally {
      setLoadingBill(false);
    }
  }, [primary]);

  useEffect(() => {
    void loadBill();
  }, [loadBill]);

  const balance = bill ? Math.max(0, bill.total_paise - bill.paid_paise) : 0;
  const paidInFull = bill ? bill.paid_paise >= bill.total_paise && bill.total_paise > 0 : false;
  const taxRows = useMemo(() => {
    if (!bill) return [];
    const rows: { label: string; value: number }[] = [];
    if (bill.cgst_paise > 0) rows.push({ label: "CGST", value: bill.cgst_paise });
    if (bill.sgst_paise > 0) rows.push({ label: "SGST", value: bill.sgst_paise });
    if (bill.igst_paise > 0) rows.push({ label: "IGST", value: bill.igst_paise });
    return rows;
  }, [bill]);

  function openBillSheet() {
    setDiscountMode("percent");
    setDiscountValue("");
    setDiscountReason("");
    setBillError(null);
    setBillPin("");
    setBillPinNeeded(false);
    setBillSheetOpen(true);
  }

  async function generateBill(event: FormEvent) {
    event.preventDefault();
    setBillError(null);
    let discountPaise = 0;
    if (discountValue.trim()) {
      if (!mayDiscount) {
        setBillError("Your role cannot apply a discount. Clear the discount or ask an owner or manager.");
        return;
      }
      if (discountMode === "flat") {
        const flat = rupeesToPaise(discountValue);
        if (flat === null || flat <= 0) {
          setBillError("Enter the discount in rupees, for example 50 or 25.50.");
          return;
        }
        discountPaise = flat;
      } else {
        const pct = Number(discountValue);
        if (!Number.isFinite(pct) || pct <= 0 || pct > 100) {
          setBillError("Enter a discount percentage between 1 and 100.");
          return;
        }
        discountPaise = Math.round((orderSubtotalPaise * pct) / 100);
      }
      if (!discountReason.trim()) {
        setBillError("Add a short reason for the discount. It is written to the audit log.");
        return;
      }
      if (discountPaise >= orderSubtotalPaise && orderSubtotalPaise > 0) {
        setBillError("Discount cannot cover the whole bill. Reduce it and try again.");
        return;
      }
    }
    setBusy(true);
    try {
      const created = await api<BillDetail>("/bills", {
        method: "POST",
        body: {
          orderId,
          discountPaise: discountPaise > 0 ? discountPaise : undefined,
          discountReason: discountPaise > 0 ? discountReason.trim() : undefined,
          managerPin: billPinNeeded && billPin ? billPin : undefined,
          idempotencyKey: `bill-${orderId}`,
        },
      });
      setBill(created);
      setBillSheetOpen(false);
      setNotice({ kind: "success", text: `Bill ${created.bill_number} generated for ${formatPaise(created.total_paise)}.` });
      onChanged();
    } catch (err) {
      if (pinError(err)) {
        setBillPinNeeded(true);
        setBillError("This discount is above the allowed limit. Enter a manager PIN to approve it.");
      } else {
        setBillError(messageFor(err));
      }
    } finally {
      setBusy(false);
    }
  }

  function openPay() {
    if (!bill) return;
    setPayMethod("cash");
    setPayAmount((balance / 100).toFixed(balance % 100 === 0 ? 0 : 2));
    setPayRef("");
    setPayError(null);
    setPayPin("");
    setPayPinNeeded(false);
    setPayOpen(true);
  }

  async function recordPayment(event: FormEvent) {
    event.preventDefault();
    if (!bill) return;
    setPayError(null);
    const amountPaise = rupeesToPaise(payAmount);
    if (amountPaise === null || amountPaise <= 0) {
      setPayError("Enter an amount greater than zero in rupees.");
      return;
    }
    if (amountPaise > balance) {
      setPayError(`Amount is more than the balance due of ${formatPaise(balance)}.`);
      return;
    }
    setBusy(true);
    try {
      const updated = await api<BillDetail>(`/bills/${bill.id}/payments`, {
        method: "POST",
        body: {
          method: payMethod,
          amountPaise,
          gatewayRef: payRef.trim() || undefined,
          managerPin: payPinNeeded && payPin ? payPin : undefined,
          idempotencyKey: `pay-${bill.id}-${crypto.randomUUID()}`,
        },
      });
      setBill(updated);
      setPayOpen(false);
      const remaining = Math.max(0, updated.total_paise - updated.paid_paise);
      setNotice({
        kind: "success",
        text: remaining === 0 ? `Bill ${updated.bill_number} paid in full.` : `Payment recorded. ${formatPaise(remaining)} still due.`,
      });
      if (remaining === 0) setReceiptOpen(true);
      onChanged();
    } catch (err) {
      if (pinError(err)) {
        setPayPinNeeded(true);
        setPayError("A manager PIN is needed to record this payment.");
      } else {
        setPayError(messageFor(err));
      }
    } finally {
      setBusy(false);
    }
  }

  function openSplit() {
    if (!bill) return;
    setSplitLineIds([]);
    setSplitName("");
    setSplitError(null);
    setSplitOpen(true);
  }

  async function splitBillNow(event: FormEvent) {
    event.preventDefault();
    if (!bill) return;
    setSplitError(null);
    const moving = bill.lines.filter((l) => splitLineIds.includes(l.id));
    const staying = bill.lines.filter((l) => !splitLineIds.includes(l.id));
    if (moving.length === 0 || staying.length === 0) {
      setSplitError("Pick at least one line for the second bill, and leave at least one on this bill.");
      return;
    }
    setBusy(true);
    try {
      const result = await api<unknown>(`/bills/${bill.id}/split`, {
        method: "POST",
        body: {
          splits: [
            { lineIds: staying.map((l) => ({ lineId: l.id, qty: l.qty })) },
            { lineIds: moving.map((l) => ({ lineId: l.id, qty: l.qty })), customerName: splitName.trim() || "Guest 2" },
          ],
        },
      });
      const resultBills = Array.isArray(result) ? result : (result as { bills?: unknown[] })?.bills;
      const count = Array.isArray(resultBills) ? resultBills.length : 2;
      setSplitOpen(false);
      setNotice({ kind: "success", text: `Bill split into ${count} bills. Each can be paid separately.` });
      await loadBill();
      onChanged();
    } catch (err) {
      setSplitError(messageFor(err));
    } finally {
      setBusy(false);
    }
  }

  async function sendToPrinter() {
    if (!bill) return;
    setPrinting(true);
    try {
      await api(`/bills/${bill.id}/print`, { method: "POST", body: {} });
      setNotice({ kind: "success", text: `Bill ${bill.bill_number} queued on the bill printer.` });
    } catch (err) {
      setNotice({ kind: "error", text: messageFor(err) });
    } finally {
      setPrinting(false);
    }
  }

  return (
    <div className="bill-panel">
      {notice ? (
        <Notice kind={notice.kind} onClose={() => setNotice(null)}>
          {notice.text}
        </Notice>
      ) : null}

      {!primary ? (
        <div className="bill-empty">
          <p className="detail-title">Bill</p>
          {canStartBill ? (
            <Button icon="receipt" onClick={openBillSheet}>
              Generate bill
            </Button>
          ) : (
            <p className="field-hint">
              {mayBill
                ? "Bills open once the kitchen marks the order ready."
                : "Your role cannot generate bills for this order."}
            </p>
          )}
        </div>
      ) : loadingBill && !bill ? (
        <p className="field-hint">Loading bill…</p>
      ) : bill ? (
        <div className="bill-card">
          <div className="bill-card-head">
            <div>
              <p className="detail-title">Bill {bill.bill_number}</p>
              <small className="cell-sub">
                Issued {formatTime(bill.issued_at)}
                {bill.discount_reason ? ` · Discount: ${bill.discount_reason}` : ""}
              </small>
            </div>
            <StatusPill tone={paidInFull ? "green" : bill.status === "void" ? "red" : "amber"}>
              {paidInFull ? "Paid" : bill.status === "void" ? "Void" : "Unpaid"}
            </StatusPill>
          </div>

          <div className="cart-totals">
            <div>
              <span>Subtotal</span>
              <span className="tnum">{formatPaise(bill.subtotal_paise)}</span>
            </div>
            {bill.discount_paise > 0 ? (
              <div>
                <span>Discount</span>
                <span className="tnum">−{formatPaise(bill.discount_paise)}</span>
              </div>
            ) : null}
            {taxRows.map((row) => (
              <div key={row.label}>
                <span>{row.label}</span>
                <span className="tnum">{formatPaise(row.value)}</span>
              </div>
            ))}
            {bill.round_off_paise !== 0 ? (
              <div>
                <span>Round off</span>
                <span className="tnum">{bill.round_off_paise > 0 ? "+" : "−"}{formatPaise(Math.abs(bill.round_off_paise))}</span>
              </div>
            ) : null}
            <div className="cart-grand">
              <span>Total</span>
              <span className="tnum">{formatPaise(bill.total_paise)}</span>
            </div>
            <div>
              <span>Paid</span>
              <span className="tnum">{formatPaise(bill.paid_paise)}</span>
            </div>
            <div className={cx(balance > 0 && "bill-due")}>
              <span>Balance due</span>
              <span className="tnum">{formatPaise(balance)}</span>
            </div>
          </div>

          {bill.payments.length > 0 ? (
            <ul className="bill-payments">
              {bill.payments.map((p) => (
                <li key={p.id}>
                  <span>
                    {p.method.toUpperCase()} {p.status === "pending" ? "(pending)" : ""}
                    {p.gateway_ref ? ` · ${p.gateway_ref}` : ""}
                  </span>
                  <span className="tnum">{formatPaise(p.amount_paise)}</span>
                </li>
              ))}
            </ul>
          ) : null}

          <div className="bill-actions">
            {balance > 0 && bill.status !== "void" && maySettle ? (
              <Button size="sm" icon="card" onClick={openPay}>
                Take payment
              </Button>
            ) : null}
            {balance > 0 && bill.status !== "void" && maySplit ? (
              <Button size="sm" variant="outline" onClick={openSplit}>
                Split bill
              </Button>
            ) : null}
            <Button size="sm" variant="outline" icon="receipt" onClick={() => setReceiptOpen(true)}>
              Receipt
            </Button>
            {mayBill ? (
              <Button size="sm" variant="ghost" icon="receipt" loading={printing} onClick={() => void sendToPrinter()}>
                Print
              </Button>
            ) : null}
          </div>

          {others.length > 0 ? (
            <p className="field-hint">
              Split parts: {others.map((b) => `${b.bill_number} (${formatPaise(b.total_paise)}, ${b.status})`).join(" · ")}
            </p>
          ) : null}
        </div>
      ) : null}

      <Sheet
        open={billSheetOpen}
        onClose={() => {
          if (!busy) setBillSheetOpen(false);
        }}
        eyebrow="Checkout"
        title="Generate bill"
        footer={
          <Button type="submit" form="generate-bill-form" loading={busy}>
            Generate bill
          </Button>
        }
      >
        <form id="generate-bill-form" className="form-stack" onSubmit={generateBill} noValidate>
          {billError ? <Notice kind="error">{billError}</Notice> : null}
          <p className="field-hint">
            Tax is calculated from the rates configured for each dish. Order subtotal: {formatPaise(orderSubtotalPaise)}.
          </p>
          <div className="segmented" role="group" aria-label="Discount type">
            <button type="button" className={cx("seg-btn", discountMode === "percent" && "active")} onClick={() => setDiscountMode("percent")}>
              Percent off
            </button>
            <button type="button" className={cx("seg-btn", discountMode === "flat" && "active")} onClick={() => setDiscountMode("flat")}>
              Rupees off
            </button>
          </div>
          <div className="form-grid-2">
            <label className="field">
              <span className="field-label">{discountMode === "percent" ? "Discount (%)" : "Discount (₹)"}</span>
              <input
                className="input tnum"
                inputMode="decimal"
                value={discountValue}
                onChange={(e) => setDiscountValue(e.target.value)}
                placeholder={discountMode === "percent" ? "e.g. 10" : "e.g. 100"}
              />
            </label>
            <label className="field">
              <span className="field-label">Reason</span>
              <input
                className="input"
                value={discountReason}
                onChange={(e) => setDiscountReason(e.target.value)}
                placeholder="e.g. Loyalty guest"
              />
            </label>
          </div>
          {billPinNeeded ? (
            <label className="field">
              <span className="field-label">Manager PIN</span>
              <input
                className="input tnum"
                type="password"
                inputMode="numeric"
                value={billPin}
                onChange={(e) => setBillPin(e.target.value)}
                placeholder="Enter manager PIN"
                autoComplete="off"
              />
            </label>
          ) : null}
        </form>
      </Sheet>

      <Sheet
        open={payOpen}
        onClose={() => {
          if (!busy) setPayOpen(false);
        }}
        eyebrow={bill ? `Bill ${bill.bill_number} · due ${formatPaise(balance)}` : "Payment"}
        title="Take payment"
        footer={
          <Button type="submit" form="bill-payment-form" loading={busy}>
            Record payment
          </Button>
        }
      >
        <form id="bill-payment-form" className="form-stack" onSubmit={recordPayment} noValidate>
          {payError ? <Notice kind="error">{payError}</Notice> : null}
          <div className="chip-row" role="group" aria-label="Payment method">
            {METHODS.map((m) => (
              <button key={m.key} type="button" className={cx("chip", payMethod === m.key && "active")} onClick={() => setPayMethod(m.key)}>
                {m.label}
              </button>
            ))}
          </div>
          <label className="field">
            <span className="field-label">Amount (₹)</span>
            <input className="input tnum" inputMode="decimal" value={payAmount} onChange={(e) => setPayAmount(e.target.value)} />
          </label>
          {payMethod === "upi" || payMethod === "card" || payMethod === "online" ? (
            <label className="field">
              <span className="field-label">Reference (optional)</span>
              <input
                className="input"
                value={payRef}
                onChange={(e) => setPayRef(e.target.value)}
                placeholder={payMethod === "upi" ? "UPI transaction ID" : "Card / gateway reference"}
              />
            </label>
          ) : null}
          {payPinNeeded ? (
            <label className="field">
              <span className="field-label">Manager PIN</span>
              <input
                className="input tnum"
                type="password"
                inputMode="numeric"
                value={payPin}
                onChange={(e) => setPayPin(e.target.value)}
                placeholder="Enter manager PIN"
                autoComplete="off"
              />
            </label>
          ) : null}
          <p className="field-hint">Part payments are allowed. Paying the full balance marks the bill paid and closes the order.</p>
        </form>
      </Sheet>

      <Sheet
        open={splitOpen}
        onClose={() => {
          if (!busy) setSplitOpen(false);
        }}
        eyebrow={bill ? `Bill ${bill.bill_number}` : "Split"}
        title="Split the bill"
        footer={
          <Button type="submit" form="bill-split-form" loading={busy} disabled={splitLineIds.length === 0}>
            Move selected items to a new bill
          </Button>
        }
      >
        <form id="bill-split-form" className="form-stack" onSubmit={splitBillNow} noValidate>
          {splitError ? <Notice kind="error">{splitError}</Notice> : null}
          <p className="field-hint">Tick the items that belong to the second guest. They move to a separate bill with their own taxes.</p>
          <ul className="split-lines">
            {(bill?.lines ?? []).map((line) => {
              const checked = splitLineIds.includes(line.id);
              return (
                <li key={line.id}>
                  <label className="split-check">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setSplitLineIds((prev) => (checked ? prev.filter((x) => x !== line.id) : [...prev, line.id]))
                      }
                    />
                    <span>
                      {line.name} × {line.qty}
                    </span>
                    <span className="tnum">{formatPaise(lineTotal(line))}</span>
                  </label>
                </li>
              );
            })}
          </ul>
          <label className="field">
            <span className="field-label">Second guest name (optional)</span>
            <input className="input" value={splitName} onChange={(e) => setSplitName(e.target.value)} placeholder="e.g. Riya" />
          </label>
        </form>
      </Sheet>

      <Sheet
        open={receiptOpen}
        onClose={() => setReceiptOpen(false)}
        eyebrow="Receipt"
        title={bill ? `Bill ${bill.bill_number}` : "Receipt"}
        footer={
          bill ? (
            <div className="cluster" style={{ width: "100%", justifyContent: "flex-end" }}>
              <Button variant="outline" icon="receipt" onClick={() => window.print()}>
                Save or print
              </Button>
              {mayBill ? (
                <Button icon="receipt" loading={printing} onClick={() => void sendToPrinter()}>
                  Send to printer
                </Button>
              ) : null}
            </div>
          ) : undefined
        }
      >
        {bill ? (
          <div className="receipt" id="bill-receipt">
            <div className="receipt-head">
              <strong>{bill.letterhead?.restaurant_name ?? "Restaurant"}</strong>
              {bill.letterhead?.outlet_name ? <span>{bill.letterhead.outlet_name}</span> : null}
              {bill.letterhead?.outlet_address || bill.letterhead?.outlet_city ? (
                <span>{[bill.letterhead.outlet_address, bill.letterhead.outlet_city].filter(Boolean).join(", ")}</span>
              ) : null}
              {bill.letterhead?.restaurant_gstin ? <span>GSTIN {bill.letterhead.restaurant_gstin}</span> : null}
            </div>
            <div className="receipt-meta">
              <span>Bill {bill.bill_number}</span>
              <span>{formatTime(bill.issued_at)}</span>
            </div>
            <table className="receipt-table">
              <thead>
                <tr>
                  <th>Item</th>
                  <th>Qty</th>
                  <th>Rate</th>
                  <th>Amount</th>
                </tr>
              </thead>
              <tbody>
                {bill.lines.map((line) => (
                  <tr key={line.id}>
                    <td>
                      {line.name}
                      {line.hsn ? <small>HSN {line.hsn}</small> : null}
                    </td>
                    <td className="tnum">{line.qty}</td>
                    <td className="tnum">{formatPaise(line.unit_price_paise)}</td>
                    <td className="tnum">{formatPaise(lineTotal(line))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="receipt-totals">
              <div>
                <span>Subtotal</span>
                <span className="tnum">{formatPaise(bill.subtotal_paise)}</span>
              </div>
              {bill.discount_paise > 0 ? (
                <div>
                  <span>Discount</span>
                  <span className="tnum">−{formatPaise(bill.discount_paise)}</span>
                </div>
              ) : null}
              {taxRows.map((row) => (
                <div key={row.label}>
                  <span>{row.label}</span>
                  <span className="tnum">{formatPaise(row.value)}</span>
                </div>
              ))}
              {bill.round_off_paise !== 0 ? (
                <div>
                  <span>Round off</span>
                  <span className="tnum">{bill.round_off_paise > 0 ? "+" : "−"}{formatPaise(Math.abs(bill.round_off_paise))}</span>
                </div>
              ) : null}
              <div className="receipt-grand">
                <span>Total</span>
                <span className="tnum">{formatPaise(bill.total_paise)}</span>
              </div>
              <div>
                <span>Paid via {bill.payments.filter((p) => p.status === "success").map((p) => p.method.toUpperCase()).join(" + ") || "—"}</span>
                <span className="tnum">{formatPaise(bill.paid_paise)}</span>
              </div>
              {balance > 0 ? (
                <div className="receipt-grand">
                  <span>Balance due</span>
                  <span className="tnum">{formatPaise(balance)}</span>
                </div>
              ) : null}
            </div>
            <p className="receipt-foot">Thank you for dining with us.</p>
          </div>
        ) : null}
      </Sheet>
    </div>
  );
}
