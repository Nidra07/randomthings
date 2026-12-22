"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Icon } from "@/components/icons";
import { Button, EmptyState, Notice, PageHeading, Skeleton, StatusPill, formatDate, formatPaise } from "@/components/ui";
import { pretty, restaurantStatusTone, subscriptionTone } from "@/components/platform/helpers";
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

type Overview = { restaurants: PlatformRestaurant[] };

export default function PlatformRestaurantsPage() {
  const [rows, setRows] = useState<PlatformRestaurant[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");

  const load = useCallback(async (initial: boolean) => {
    if (!initial) setRefreshing(true);
    try {
      const res = await api<Overview>("/platform/overview");
      setRows(res.restaurants);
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

  const visible = useMemo(() => {
    if (!rows) return [];
    const q = query.trim().toLowerCase();
    return rows.filter((r) => {
      if (statusFilter !== "all" && r.status !== statusFilter) return false;
      if (q && !`${r.name} ${r.slug} ${r.city ?? ""}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [rows, query, statusFilter]);

  return (
    <div>
      <PageHeading
        eyebrow="Platform console"
        title="Tenants"
        description="Every restaurant on Restro OS. Open a tenant to change its status, renew a plan or review invoice history."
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

      <section className="section-card">
        <div className="section-card-head">
          <div>
            <h2>All tenants</h2>
            <p>{rows ? `${visible.length} of ${rows.length} shown` : "Loading…"}</p>
          </div>
        </div>
        <div className="section-card-body">
          <div className="filter-bar" style={{ marginBottom: 14 }}>
            <label className="search-box">
              <Icon name="search" size={16} />
              <span className="sr-only">Search tenants</span>
              <input
                className="input"
                type="search"
                placeholder="Search by name, slug or city"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
            <div className="segmented" role="group" aria-label="Filter by status">
              {["all", "active", "read_only", "suspended"].map((s) => (
                <button
                  key={s}
                  type="button"
                  className={statusFilter === s ? "seg-btn active" : "seg-btn"}
                  aria-pressed={statusFilter === s}
                  onClick={() => setStatusFilter(s)}
                >
                  {s === "all" ? "All" : pretty(s)}
                </button>
              ))}
            </div>
          </div>

          {loading ? (
            <div className="stack">
              {[0, 1, 2, 3].map((i) => (
                <Skeleton key={i} style={{ height: 56, borderRadius: 12 }} />
              ))}
            </div>
          ) : visible.length === 0 ? (
            <EmptyState
              icon="building"
              title={rows && rows.length > 0 ? "No tenants match those filters" : "No tenants yet"}
              body={
                rows && rows.length > 0
                  ? "Clear the search or pick a different status to see more restaurants."
                  : "Restaurants appear here as soon as someone signs up."
              }
            />
          ) : (
            <div className="table-scroll">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Restaurant</th>
                    <th>Account</th>
                    <th>Plan</th>
                    <th>Trial / renewal</th>
                    <th>Staff</th>
                    <th>GMV</th>
                    <th aria-label="Actions" />
                  </tr>
                </thead>
                <tbody>
                  {visible.map((r) => (
                    <tr key={r.id}>
                      <td>
                        <Link href={`/platform/restaurants/${r.id}`} className="cell-strong text-link">
                          {r.name}
                        </Link>
                        <small className="cell-sub">
                          {r.city ? `${r.city} · ` : ""}
                          {r.outlets} {r.outlets === 1 ? "outlet" : "outlets"} · {r.orders_total} orders
                        </small>
                      </td>
                      <td>
                        <StatusPill tone={restaurantStatusTone(r.status)}>{pretty(r.status)}</StatusPill>
                      </td>
                      <td>
                        <strong className="cell-strong">{pretty(r.plan_code, "No plan")}</strong>
                        <small className="cell-sub">
                          <StatusPill tone={subscriptionTone(r.subscription_status)}>{pretty(r.subscription_status, "—")}</StatusPill>
                        </small>
                      </td>
                      <td className="cell-sub">
                        {r.subscription_status === "trial"
                          ? `Trial ends ${formatDate(r.trial_ends_at)}`
                          : r.current_period_end
                            ? `Renews ${formatDate(r.current_period_end)}`
                            : "Not scheduled"}
                      </td>
                      <td className="tnum">{r.staff}</td>
                      <td className="tnum">{formatPaise(r.gmv_paise)}</td>
                      <td>
                        <Link href={`/platform/restaurants/${r.id}`} className="btn btn-outline btn-sm">
                          Open
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
