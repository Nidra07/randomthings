"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Icon, type IconName } from "@/components/icons";
import { Button, EmptyState, Notice, PageHeading, Sheet, Skeleton, StatusPill, formatPaise, formatTime } from "@/components/ui";
import { api, messageFor } from "@/lib/client";
import { OrderBilling } from "@/components/app/order-billing";
import { can, useSession } from "@/components/app/session";

type OrderListRow = {
  id: string;
  order_number: string;
  channel: string;
  source: string;
  status: string;
  total_paise: number;
  subtotal_paise: number;
  tax_paise: number;
  discount_paise: number;
  customer_name: string | null;
  customer_phone: string | null;
  placed_at: string;
  table_name: string | null;
  bill_number: string | null;
  bill_status: string | null;
  bill_id: string | null;
};

type OrderListResponse = {
  orders: OrderListRow[];
  total: number;
  counts: { status: string; c: number }[];
};

type OrderLine = {
  id: string;
  name: string;
  qty: number;
  unit_price_paise?: number;
  price_paise?: number;
  line_total_paise: number;
  status: string;
  notes?: string | null;
  modifiers_json?: string | null;
};

type OrderDetail = OrderListRow & {
  notes: string | null;
  cancel_reason: string | null;
  lines: OrderLine[];
  bills: { id: string; bill_number: string; status: string; total_paise: number; paid_paise?: number }[];
};

const FILTERS: { key: string; label: string }[] = [
  { key: "", label: "All" },
  { key: "active", label: "Active" },
  { key: "placed", label: "New" },
  { key: "preparing", label: "Preparing" },
  { key: "ready", label: "Ready" },
  { key: "completed", label: "Completed" },
  { key: "cancelled,rejected", label: "Cancelled" },
];

const CHANNEL_ICON: Record<string, IconName> = { dine_in: "table", takeaway: "package", delivery: "building" };
const CHANNEL_LABEL: Record<string, string> = { dine_in: "Dine-in", takeaway: "Takeaway", delivery: "Delivery" };

function statusTone(status: string): "neutral" | "green" | "amber" | "red" | "ink" {
  if (status === "completed" || status === "served") return "green";
  if (status === "cancelled" || status === "rejected") return "red";
  if (status === "ready") return "ink";
  if (status === "placed" || status === "pending_approval" || status === "accepted" || status === "preparing") return "amber";
  return "neutral";
}

function prettyStatus(status: string): string {
  return status.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
}

function nextActions(status: string): { label: string; next: string; primary: boolean }[] {
  switch (status) {
    case "pending_approval":
      return [
        { label: "Accept", next: "accepted", primary: true },
        { label: "Reject", next: "rejected", primary: false },
      ];
    case "placed":
      return [
        { label: "Accept order", next: "accepted", primary: true },
        { label: "Cancel", next: "cancelled", primary: false },
      ];
    case "accepted":
      return [
        { label: "Start preparing", next: "preparing", primary: true },
        { label: "Cancel", next: "cancelled", primary: false },
      ];
    case "preparing":
      return [
        { label: "Mark ready", next: "ready", primary: true },
        { label: "Cancel", next: "cancelled", primary: false },
      ];
    case "ready":
      return [
        { label: "Mark served", next: "served", primary: false },
        { label: "Complete", next: "completed", primary: true },
      ];
    case "served":
      return [{ label: "Complete order", next: "completed", primary: true }];
    default:
      return [];
  }
}

export default function OrdersPage() {
  const session = useSession();
  const [filter, setFilter] = useState("");
  const [query, setQuery] = useState("");
  const [data, setData] = useState<OrderListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<OrderDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [acting, setActing] = useState(false);
  const requestSeq = useRef(0);

  const load = useCallback(
    async (initial: boolean) => {
      const seq = ++requestSeq.current;
      if (!initial) setRefreshing(true);
      try {
        const params = new URLSearchParams();
        if (filter) params.set("status", filter);
        if (query.trim()) params.set("q", query.trim());
        params.set("limit", "100");
        const res = await api<OrderListResponse>(`/orders?${params.toString()}`);
        if (seq !== requestSeq.current) return;
        setData(res);
        setError(null);
      } catch (err) {
        if (seq === requestSeq.current) setError(messageFor(err));
      } finally {
        if (seq === requestSeq.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [filter, query]
  );

  useEffect(() => {
    const timer = setTimeout(() => void load(false), query ? 280 : 0);
    return () => clearTimeout(timer);
  }, [load, query]);

  const openOrder = useCallback(async (id: string) => {
    setSelectedId(id);
    setDetail(null);
    setDetailLoading(true);
    try {
      const res = await api<OrderDetail>(`/orders/${id}`);
      setDetail(res);
    } catch (err) {
      setNotice({ kind: "error", text: messageFor(err) });
      setSelectedId(null);
    } finally {
      setDetailLoading(false);
    }
  }, []);

  async function transition(next: string) {
    if (!detail || acting) return;
    setActing(true);
    try {
      await api(`/orders/${detail.id}/status`, {
        method: "PATCH",
        body: { status: next, reason: next === "cancelled" || next === "rejected" ? "Updated from staff app" : undefined },
      });
      setNotice({ kind: "success", text: `Order #${detail.order_number} moved to ${prettyStatus(next).toLowerCase()}.` });
      const refreshed = await api<OrderDetail>(`/orders/${detail.id}`).catch(() => null);
      if (refreshed) setDetail(refreshed);
      await load(false);
    } catch (err) {
      setNotice({ kind: "error", text: messageFor(err) });
    } finally {
      setActing(false);
    }
  }

  const countByKey = useMemo(() => {
    const counts = data?.counts ?? [];
    const total = counts.reduce((sum, c) => sum + c.c, 0);
    const map: Record<string, number> = { active: total };
    for (const c of counts) map[c.status] = c.c;
    map["cancelled,rejected"] = 0;
    return map;
  }, [data]);

  return (
    <div>
      <PageHeading
        eyebrow="Orders"
        title="Order list"
        description="Every ticket from the floor and takeaway counter. Open one to see lines and move it to the next stage."
        actions={
          <Button variant="outline" icon="refresh" loading={refreshing} onClick={() => void load(false)}>
            Refresh
          </Button>
        }
      />

      {error ? (
        <div style={{ marginBottom: 16 }}>
          <Notice kind="error">{error}</Notice>
        </div>
      ) : null}
      {notice ? (
        <div style={{ marginBottom: 16 }}>
          <Notice kind={notice.kind} onClose={() => setNotice(null)}>
            {notice.text}
          </Notice>
        </div>
      ) : null}

      <div className="filter-bar">
        <div className="search-box">
          <Icon name="search" size={18} />
          <input
            className="input"
            placeholder="Search order no., guest name or phone"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            aria-label="Search orders"
          />
        </div>
        <div className="segmented" role="tablist" aria-label="Filter orders by status">
          {FILTERS.map((item) => {
            const count = item.key && item.key !== "cancelled,rejected" ? countByKey[item.key] : undefined;
            return (
              <button
                key={item.key || "all"}
                type="button"
                role="tab"
                aria-selected={filter === item.key}
                className="seg-btn"
                onClick={() => setFilter(item.key)}
              >
                {item.label}
                {count !== undefined && count > 0 ? ` (${count})` : ""}
              </button>
            );
          })}
        </div>
      </div>

      <section className="section-card">
        <div className="section-card-body">
          {loading && !data ? (
            <div style={{ display: "grid", gap: 10 }}>
              {[0, 1, 2, 3].map((i) => (
                <Skeleton key={i} style={{ height: 58, borderRadius: 12 }} />
              ))}
            </div>
          ) : data && data.orders.length === 0 ? (
            <EmptyState
              icon="receipt"
              title={query ? "No orders match that search" : "No orders in this view"}
              body={query ? "Check the order number or clear the search." : "Try another status filter, or fire an order from the floor map."}
            />
          ) : data ? (
            <div className="order-list">
              {data.orders.map((order) => (
                <button key={order.id} type="button" className="order-row" onClick={() => void openOrder(order.id)}>
                  <span className="activity-ico" aria-hidden="true">
                    <Icon name={CHANNEL_ICON[order.channel] ?? "receipt"} size={18} />
                  </span>
                  <div className="activity-main">
                    <strong className="order-row-title">
                      #{order.order_number}
                      {order.table_name ? ` · ${order.table_name}` : ` · ${CHANNEL_LABEL[order.channel] ?? order.channel}`}
                    </strong>
                    <small className="order-row-sub">
                      {order.customer_name || CHANNEL_LABEL[order.channel] || "Walk-in"} · {formatTime(order.placed_at)}
                      {order.bill_number ? ` · Bill ${order.bill_number} (${order.bill_status})` : ""}
                    </small>
                  </div>
                  <div className="order-row-side">
                    <span className="order-row-total tnum">{formatPaise(order.total_paise)}</span>
                    <StatusPill tone={statusTone(order.status)}>{prettyStatus(order.status)}</StatusPill>
                  </div>
                </button>
              ))}
            </div>
          ) : null}
        </div>
      </section>
      {data ? (
        <p className="field-hint" style={{ marginTop: 10 }}>
          Showing {data.orders.length} of {data.total} {data.total === 1 ? "order" : "orders"}.
        </p>
      ) : null}

      <Sheet
        open={Boolean(selectedId)}
        onClose={() => {
          if (acting) return;
          setSelectedId(null);
        }}
        title={detail ? `Order #${detail.order_number}` : "Order"}
        eyebrow={detail ? `${CHANNEL_LABEL[detail.channel] ?? detail.channel}${detail.table_name ? ` · ${detail.table_name}` : ""} · ${formatTime(detail.placed_at)}` : "Loading order"}
        width={500}
        footer={
          detail ? (
            nextActions(detail.status).length > 0 ? (
              <div className="cluster" style={{ width: "100%", justifyContent: "flex-end" }}>
                {nextActions(detail.status).map((action) => (
                  <Button
                    key={action.next}
                    variant={action.primary ? "primary" : "outline"}
                    loading={acting && action.primary}
                    disabled={acting}
                    onClick={() => void transition(action.next)}
                  >
                    {action.label}
                  </Button>
                ))}
              </div>
            ) : (
              <span className="field-hint">This order is closed. No further status changes.</span>
            )
          ) : undefined
        }
      >
        {detailLoading || !detail ? (
          <div style={{ display: "grid", gap: 10 }}>
            <Skeleton style={{ height: 44, borderRadius: 10 }} />
            <Skeleton style={{ height: 120, borderRadius: 10 }} />
            <Skeleton style={{ height: 90, borderRadius: 10 }} />
          </div>
        ) : (
          <div style={{ display: "grid", gap: 14 }}>
            <div>
              <StatusPill tone={statusTone(detail.status)}>{prettyStatus(detail.status)}</StatusPill>
            </div>

            <div className="section-card" style={{ boxShadow: "none" }}>
              <div className="section-card-body" style={{ paddingTop: 12 }}>
                <div className="detail-row">
                  <span>Guest</span>
                  <strong>{detail.customer_name || "Walk-in guest"}</strong>
                </div>
                {detail.customer_phone ? (
                  <div className="detail-row">
                    <span>Phone</span>
                    <strong>{detail.customer_phone}</strong>
                  </div>
                ) : null}
                <div className="detail-row">
                  <span>Source</span>
                  <strong>{detail.source === "qr" ? "QR table order" : detail.source === "pos" ? "Staff POS" : detail.source}</strong>
                </div>
                <div className="detail-row">
                  <span>Placed</span>
                  <strong>{formatTime(detail.placed_at)}</strong>
                </div>
                {detail.notes ? (
                  <div className="detail-row">
                    <span>Notes</span>
                    <strong>{detail.notes}</strong>
                  </div>
                ) : null}
                {detail.cancel_reason ? (
                  <div className="detail-row">
                    <span>Cancel reason</span>
                    <strong>{detail.cancel_reason}</strong>
                  </div>
                ) : null}
              </div>
            </div>

            <div>
              <p className="detail-title">Items</p>
              <div className="cart-box" style={{ marginTop: 8 }}>
                <div className="cart-lines">
                  {detail.lines
                    .filter((line) => line.status !== "cancelled")
                    .map((line) => (
                      <div key={line.id} className="cart-line">
                        <div>
                          <strong>
                            {line.name} × {line.qty}
                          </strong>
                          {line.notes ? <small>{line.notes}</small> : null}
                        </div>
                        <span className="tnum">{formatPaise(line.line_total_paise)}</span>
                      </div>
                    ))}
                </div>
                <div className="cart-totals">
                  <div>
                    <span>Subtotal</span>
                    <span className="tnum">{formatPaise(detail.subtotal_paise)}</span>
                  </div>
                  {detail.discount_paise > 0 ? (
                    <div>
                      <span>Discount</span>
                      <span className="tnum">−{formatPaise(detail.discount_paise)}</span>
                    </div>
                  ) : null}
                  <div>
                    <span>Tax</span>
                    <span className="tnum">{formatPaise(detail.tax_paise)}</span>
                  </div>
                  <div className="cart-grand">
                    <span>Total</span>
                    <span className="tnum">{formatPaise(detail.total_paise)}</span>
                  </div>
                </div>
              </div>
            </div>

            <OrderBilling
              orderId={detail.id}
              orderStatus={detail.status}
              orderSubtotalPaise={detail.subtotal_paise}
              bills={detail.bills}
              mayBill={can(session, "billing.bill")}
              maySettle={can(session, "billing.settle")}
              maySplit={can(session, "billing.split")}
              mayDiscount={can(session, "orders.discount")}
              onChanged={() => {
                void api<OrderDetail>(`/orders/${detail.id}`)
                  .then((refreshed) => setDetail(refreshed))
                  .catch(() => null);
                void load(false);
              }}
            />
          </div>
        )}
      </Sheet>
    </div>
  );
}
