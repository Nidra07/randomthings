"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Icon, type IconName } from "@/components/icons";
import { useSession } from "@/components/app/session";
import { Button, ButtonLink, EmptyState, Notice, PageHeading, Skeleton, StatusPill, formatPaise, formatTime } from "@/components/ui";
import { api, messageFor } from "@/lib/client";

type Dashboard = {
  today: string;
  sales_paise: number;
  bills_today: number;
  refunds_paise: number;
  open_orders: number;
  completed_today: number;
  orders_today: number;
  tables_total: number;
  tables_occupied: number;
  low_stock: { id: string; name: string; unit: string; stock_qty: number; low_stock_threshold: number }[];
  assistance_requests: { id: string; table_name: string | null; reason?: string | null; created_at: string }[];
  recent_orders: { id: string; order_number: string; channel: string; status: string; total_paise: number; customer_name: string | null; placed_at: string; table_name: string | null }[];
  top_items: { name: string; qty: number; revenue_paise: number }[];
  pending_reservations: number;
};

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

function greeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

export default function AppOverviewPage() {
  const session = useSession();
  const [data, setData] = useState<Dashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async (initial: boolean) => {
    if (!initial) setRefreshing(true);
    try {
      const result = await api<Dashboard>("/reports/dashboard");
      setData(result);
      setError(null);
    } catch (err) {
      setError(messageFor(err));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load(true);
  }, [load]);

  const firstName = useMemo(() => session.user.name.split(/\s+/)[0] || "there", [session.user.name]);
  const todayLabel = useMemo(
    () => new Date().toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" }),
    []
  );

  if (loading) {
    return (
      <div>
        <PageHeading eyebrow="Today" title="Loading the overview…" />
        <div className="stat-grid">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} style={{ height: 132, borderRadius: 18 }} />
          ))}
        </div>
        <Skeleton style={{ height: 280, borderRadius: 18, marginTop: 18 }} />
      </div>
    );
  }

  return (
    <div>
      <PageHeading
        eyebrow={`Today · ${todayLabel}`}
        title={`${greeting()}, ${firstName}.`}
        description={`Here is how ${session.outlet?.name ?? "the outlet"} is running right now.`}
        actions={
          <>
            <Button variant="outline" icon="refresh" loading={refreshing} onClick={() => void load(false)}>
              Refresh
            </Button>
            <ButtonLink href="/app/tables" icon="fire">
              Open floor
            </ButtonLink>
          </>
        }
      />

      {error ? (
        <div style={{ marginBottom: 16 }}>
          <Notice kind="error">{error}</Notice>
        </div>
      ) : null}

      {data ? (
        <>
          <div className="stat-grid">
            <div className="stat-card stat-card-accent">
              <span className="stat-label">
                <Icon name="receipt" size={16} /> Sales today
              </span>
              <strong className="stat-value tnum">{formatPaise(data.sales_paise)}</strong>
              <span className="stat-sub">
                {data.bills_today} paid {data.bills_today === 1 ? "bill" : "bills"}
                {data.refunds_paise > 0 ? ` · ${formatPaise(data.refunds_paise)} refunded` : ""}
              </span>
            </div>
            <div className="stat-card stat-card-ink">
              <span className="stat-label">
                <Icon name="fire" size={16} /> Open orders
              </span>
              <strong className="stat-value tnum">{data.open_orders}</strong>
              <span className="stat-sub">
                {data.completed_today} completed · {data.orders_today} placed today
              </span>
            </div>
            <div className="stat-card">
              <span className="stat-label">
                <Icon name="table" size={16} /> Tables seated
              </span>
              <strong className="stat-value tnum">
                {data.tables_occupied}/{data.tables_total}
              </strong>
              <span className="stat-sub">
                {data.tables_total - data.tables_occupied} free right now
                {data.pending_reservations > 0 ? ` · ${data.pending_reservations} upcoming bookings` : ""}
              </span>
            </div>
            <div className="stat-card">
              <span className="stat-label">
                <Icon name="alert" size={16} /> Low stock
              </span>
              <strong className="stat-value tnum">{data.low_stock.length}</strong>
              <span className="stat-sub">
                {data.low_stock.length === 0 ? "Everything above threshold" : "ingredients at or below reorder level"}
              </span>
            </div>
          </div>

          <div className="dash-grid">
            <div className="stack">
              <section className="section-card">
                <div className="section-card-head">
                  <div>
                    <h2>Live orders</h2>
                    <p>Latest tickets from the floor and takeaway counter</p>
                  </div>
                  <Link href="/app/orders" className="btn btn-ghost btn-sm">
                    <span>All orders</span>
                    <Icon name="chevron-right" size={16} />
                  </Link>
                </div>
                <div className="section-card-body">
                  {data.recent_orders.length === 0 ? (
                    <EmptyState
                      icon="receipt"
                      title="No orders yet today"
                      body="Open the floor map, pick a table and fire the first round to the kitchen."
                      action={
                        <ButtonLink href="/app/tables" icon="fire">
                          Open floor map
                        </ButtonLink>
                      }
                    />
                  ) : (
                    <div className="activity-list">
                      {data.recent_orders.map((order) => (
                        <Link key={order.id} href="/app/orders" className="order-row">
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
                            </small>
                          </div>
                          <div className="order-row-side">
                            <span className="order-row-total tnum">{formatPaise(order.total_paise)}</span>
                            <StatusPill tone={statusTone(order.status)}>{prettyStatus(order.status)}</StatusPill>
                          </div>
                        </Link>
                      ))}
                    </div>
                  )}
                </div>
              </section>

              <section className="section-card">
                <div className="section-card-head">
                  <div>
                    <h2>Top items today</h2>
                    <p>Ranked by quantity on paid bills</p>
                  </div>
                </div>
                <div className="section-card-body">
                  {data.top_items.length === 0 ? (
                    <EmptyState icon="chef" title="No settled bills yet" body="Top sellers appear here once today's bills are paid." />
                  ) : (
                    <div className="table-scroll">
                      <table className="data-table">
                        <thead>
                          <tr>
                            <th>Item</th>
                            <th>Qty</th>
                            <th>Revenue</th>
                          </tr>
                        </thead>
                        <tbody>
                          {data.top_items.map((item) => (
                            <tr key={item.name}>
                              <td>{item.name}</td>
                              <td className="tnum">{item.qty}</td>
                              <td className="tnum">{formatPaise(item.revenue_paise)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </section>
            </div>

            <div className="stack">
              <section className="section-card">
                <div className="section-card-head">
                  <div>
                    <h2>Quick actions</h2>
                    <p>Jump straight to the busiest screens</p>
                  </div>
                </div>
                <div className="section-card-body">
                  <div className="quick-grid">
                    <Link href="/app/tables" className="quick-card">
                      <span className="activity-ico" aria-hidden="true">
                        <Icon name="fire" size={18} />
                      </span>
                      <div>
                        <strong>Fire an order</strong>
                        <small>Pick a table on the floor map</small>
                      </div>
                    </Link>
                    <Link href="/app/orders" className="quick-card">
                      <span className="activity-ico" aria-hidden="true">
                        <Icon name="receipt" size={18} />
                      </span>
                      <div>
                        <strong>Track orders</strong>
                        <small>Move tickets to ready or done</small>
                      </div>
                    </Link>
                    <Link href="/app/tables" className="quick-card">
                      <span className="activity-ico" aria-hidden="true">
                        <Icon name="table" size={18} />
                      </span>
                      <div>
                        <strong>{data.tables_occupied} seated</strong>
                        <small>{data.tables_total} tables on the floor</small>
                      </div>
                    </Link>
                    <Link href="/app/orders?status=active" className="quick-card">
                      <span className="activity-ico" aria-hidden="true">
                        <Icon name="chef" size={18} />
                      </span>
                      <div>
                        <strong>{data.open_orders} in progress</strong>
                        <small>See what the kitchen is working on</small>
                      </div>
                    </Link>
                  </div>
                </div>
              </section>

              <section className="section-card">
                <div className="section-card-head">
                  <div>
                    <h2>Low stock</h2>
                    <p>Ingredients at or below their reorder threshold</p>
                  </div>
                </div>
                <div className="section-card-body">
                  {data.low_stock.length === 0 ? (
                    <EmptyState icon="package" title="Stock looks healthy" body="No ingredient has crossed its low-stock threshold." />
                  ) : (
                    <div className="activity-list">
                      {data.low_stock.map((item) => (
                        <div key={item.id} className="activity-row">
                          <span className="activity-ico amber" aria-hidden="true">
                            <Icon name="alert" size={18} />
                          </span>
                          <div className="activity-main">
                            <strong>{item.name}</strong>
                            <small>
                              {item.stock_qty} {item.unit} left · reorder at {item.low_stock_threshold} {item.unit}
                            </small>
                          </div>
                          <span className="activity-side">
                            <StatusPill tone="amber">Low</StatusPill>
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </section>

              {data.assistance_requests.length > 0 ? (
                <section className="section-card">
                  <div className="section-card-head">
                    <div>
                      <h2>Guest assistance</h2>
                      <p>Open requests from the floor</p>
                    </div>
                  </div>
                  <div className="section-card-body">
                    <div className="activity-list">
                      {data.assistance_requests.map((req) => (
                        <div key={req.id} className="activity-row">
                          <span className="activity-ico" aria-hidden="true">
                            <Icon name="bell" size={18} />
                          </span>
                          <div className="activity-main">
                            <strong>{req.table_name ?? "Table"}</strong>
                            <small>{req.reason || "Needs attention"} · {formatTime(req.created_at)}</small>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </section>
              ) : null}
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}
