"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Icon } from "@/components/icons";
import { Button, ButtonLink, EmptyState, Notice, PageHeading, Skeleton, StatusPill, formatDate, formatPaise } from "@/components/ui";
import { api, messageFor } from "@/lib/client";

type PlatformRestaurant = {
  id: string;
  name: string;
  slug: string;
  status: string;
  city: string | null;
  created_at: string;
  plan_code: string | null;
  subscription_status: string | null;
  trial_ends_at: string | null;
  current_period_end: string | null;
  outlets: number;
  staff: number;
  orders_total: number;
  gmv_paise: number;
};

type PlatformPlan = { code: string; name: string; price_paise: number; features_json: string; active: number };

type PlatformOverview = {
  admin: { id: string; name: string };
  totals: {
    restaurants: number;
    active: number;
    suspended: number;
    trials: number;
    mrr_paise: number;
    gmv_paise: number;
  };
  restaurants: PlatformRestaurant[];
  plans: PlatformPlan[];
};

function subscriptionTone(status: string | null): "green" | "amber" | "red" | "neutral" {
  if (status === "active") return "green";
  if (status === "trial") return "amber";
  if (status === "past_due" || status === "cancelled" || status === "canceled") return "red";
  return "neutral";
}

function pretty(value: string | null): string {
  if (!value) return "No plan";
  return value.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
}

export default function PlatformOverviewPage() {
  const [data, setData] = useState<PlatformOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (initial: boolean) => {
    if (!initial) setRefreshing(true);
    try {
      const res = await api<PlatformOverview>("/platform/overview");
      setData(res);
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

  const planMix = useMemo(() => {
    if (!data) return [];
    const total = data.restaurants.length || 1;
    return data.plans
      .map((plan) => {
        const tenants = data.restaurants.filter((r) => r.plan_code === plan.code);
        const active = tenants.filter((r) => r.subscription_status === "active").length;
        return {
          plan,
          tenants: tenants.length,
          share: Math.round((tenants.length / total) * 100),
          mrr: active * plan.price_paise,
        };
      })
      .filter((row) => row.tenants > 0);
  }, [data]);

  const trials = useMemo(() => (data ? data.restaurants.filter((r) => r.subscription_status === "trial") : []), [data]);

  if (loading) {
    return (
      <div>
        <PageHeading eyebrow="Platform console" title="Loading tenant overview…" />
        <div className="stat-grid">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} style={{ height: 132, borderRadius: 18 }} />
          ))}
        </div>
        <Skeleton style={{ height: 300, borderRadius: 18, marginTop: 18 }} />
      </div>
    );
  }

  return (
    <div>
      <PageHeading
        eyebrow="Platform console"
        title="Tenants, MRR and GMV."
        description="Subscription health and trading volume across every restaurant on Restro OS. Figures update from live bills and subscriptions."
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

      {data ? (
        <>
          <div className="stat-grid">
            <div className="stat-card stat-card-accent">
              <span className="stat-label">
                <Icon name="card" size={16} /> Monthly recurring revenue
              </span>
              <strong className="stat-value tnum">{formatPaise(data.totals.mrr_paise)}</strong>
              <span className="stat-sub">From active subscriptions only; trials excluded</span>
            </div>
            <div className="stat-card stat-card-ink">
              <span className="stat-label">
                <Icon name="chart" size={16} /> Gross merchandise value
              </span>
              <strong className="stat-value tnum">{formatPaise(data.totals.gmv_paise)}</strong>
              <span className="stat-sub">Paid bills across all tenants, all time</span>
            </div>
            <div className="stat-card">
              <span className="stat-label">
                <Icon name="building" size={16} /> Tenants
              </span>
              <strong className="stat-value tnum">{data.totals.restaurants}</strong>
              <span className="stat-sub">
                {data.totals.active} active
                {data.totals.suspended > 0 ? ` · ${data.totals.suspended} suspended` : ""}
                {data.totals.trials > 0 ? ` · ${data.totals.trials} on trial` : ""}
              </span>
            </div>
            <div className="stat-card">
              <span className="stat-label">
                <Icon name="clock" size={16} /> Trials running
              </span>
              <strong className="stat-value tnum">{data.totals.trials}</strong>
              <span className="stat-sub">{trials.length > 0 ? "Convert before trial end date" : "No trials in progress"}</span>
            </div>
          </div>

          <div className="dash-grid">
            <section className="section-card">
              <div className="section-card-head">
                <div>
                  <h2>Tenants</h2>
                  <p>Every restaurant with plan, team size, orders and paid GMV</p>
                </div>
              </div>
              <div className="section-card-body">
                {data.restaurants.length === 0 ? (
                  <EmptyState icon="building" title="No tenants yet" body="Restaurants appear here as soon as someone signs up." />
                ) : (
                  <div className="table-scroll">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Restaurant</th>
                          <th>Plan</th>
                          <th>Outlets</th>
                          <th>Staff</th>
                          <th>Orders</th>
                          <th>GMV</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.restaurants.map((r) => (
                          <tr key={r.id}>
                            <td>
                              <Link href={`/platform/restaurants/${r.id}`} className="cell-strong text-link">
                                {r.name}
                              </Link>
                              <small className="cell-sub">
                                {r.city ? `${r.city} · ` : ""}
                                {r.status}
                              </small>
                            </td>
                            <td>
                              <strong className="cell-strong">{pretty(r.plan_code)}</strong>
                              <StatusPill tone={subscriptionTone(r.subscription_status)}>{pretty(r.subscription_status)}</StatusPill>
                            </td>
                            <td className="tnum">{r.outlets}</td>
                            <td className="tnum">{r.staff}</td>
                            <td className="tnum">{r.orders_total}</td>
                            <td className="tnum">{formatPaise(r.gmv_paise)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </section>

            <div className="stack">
              <section className="section-card">
                <div className="section-card-head">
                  <div>
                    <h2>Plan mix</h2>
                    <p>Tenant share by subscription plan</p>
                  </div>
                </div>
                <div className="section-card-body">
                  {planMix.length === 0 ? (
                    <EmptyState icon="layers" title="No plan data" body="Plan distribution appears once tenants subscribe." />
                  ) : (
                    <div className="plan-mix">
                      {planMix.map((row) => (
                        <div key={row.plan.code} className="plan-mix-row">
                          <div className="plan-mix-top">
                            <strong>{row.plan.name}</strong>
                            <span>
                              {row.tenants} {row.tenants === 1 ? "tenant" : "tenants"} · {row.share}%
                            </span>
                          </div>
                          <div className="progress" aria-hidden="true">
                            <span style={{ width: `${row.share}%` }} />
                          </div>
                          <p className="field-hint" style={{ marginTop: 4 }}>
                            {formatPaise(row.plan.price_paise)}/month · {formatPaise(row.mrr)} MRR
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </section>

              <section className="section-card">
                <div className="section-card-head">
                  <div>
                    <h2>Trials</h2>
                    <p>Tenants still deciding</p>
                  </div>
                </div>
                <div className="section-card-body">
                  {trials.length === 0 ? (
                    <EmptyState icon="clock" title="No trials running" body="Every tenant is on a paid or custom agreement." />
                  ) : (
                    <div className="activity-list">
                      {trials.map((r) => (
                        <div key={r.id} className="activity-row">
                          <span className="activity-ico amber" aria-hidden="true">
                            <Icon name="clock" size={18} />
                          </span>
                          <div className="activity-main">
                            <strong>{r.name}</strong>
                            <small>
                              {pretty(r.plan_code)} · trial ends {formatDate(r.trial_ends_at)}
                            </small>
                          </div>
                          <span className="activity-side">
                            <StatusPill tone="amber">Trial</StatusPill>
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </section>

              <section className="section-card">
                <div className="section-card-head">
                  <div>
                    <h2>Surfaces</h2>
                    <p>Jump to what guests and staff see</p>
                  </div>
                </div>
                <div className="section-card-body">
                  <div className="quick-grid" style={{ gridTemplateColumns: "repeat(2, minmax(0, 1fr))" }}>
                    <Link href="/" className="quick-card">
                      <span className="activity-ico" aria-hidden="true">
                        <Icon name="sparkle" size={18} />
                      </span>
                      <div>
                        <strong>Marketing site</strong>
                        <small>Live pricing &amp; signup</small>
                      </div>
                    </Link>
                    <Link href="/login" className="quick-card">
                      <span className="activity-ico" aria-hidden="true">
                        <Icon name="chef" size={18} />
                      </span>
                      <div>
                        <strong>Staff login</strong>
                        <small>Open a tenant workspace</small>
                      </div>
                    </Link>
                  </div>
                </div>
              </section>

              <ButtonLink href="/platform/login" variant="ghost" className="btn-block">
                Switch platform admin
              </ButtonLink>
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}
