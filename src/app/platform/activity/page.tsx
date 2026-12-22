"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Icon } from "@/components/icons";
import { Button, EmptyState, Notice, PageHeading, Skeleton, formatDate, formatPaise } from "@/components/ui";
import { actionLabel } from "@/components/platform/helpers";
import { api, messageFor } from "@/lib/client";

type ActivityRow = {
  id: string;
  restaurant_id: string;
  restaurant_name: string | null;
  action: string;
  entity_type: string | null;
  entity_id: string | null;
  actor_name: string | null;
  actor_role: string | null;
  reason: string | null;
  before_json: string | null;
  after_json: string | null;
  created_at: string;
};

type Tenant = { id: string; name: string };

const ACTIONS = [
  { value: "", label: "All activity" },
  { value: "platform", label: "Platform actions" },
  { value: "subscription", label: "Subscription" },
  { value: "invoice", label: "Invoice" },
  { value: "bill.void", label: "Voided bills" },
  { value: "discount", label: "Discounts" },
];

export default function PlatformActivityPage() {
  const [rows, setRows] = useState<ActivityRow[] | null>(null);
  const [tenants, setTenants] = useState<Tenant[]>([]);
  const [restaurantId, setRestaurantId] = useState("");
  const [action, setAction] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<{ restaurants: Tenant[] }>("/platform/overview")
      .then((res) => setTenants(res.restaurants.map((r) => ({ id: r.id, name: r.name }))))
      .catch(() => undefined);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (restaurantId) qs.set("restaurantId", restaurantId);
      if (action) qs.set("action", action);
      qs.set("limit", "200");
      setRows(await api<ActivityRow[]>(`/platform/activity?${qs.toString()}`));
      setError(null);
    } catch (err) {
      setError(messageFor(err));
    } finally {
      setLoading(false);
    }
  }, [restaurantId, action]);

  useEffect(() => {
    void load();
  }, [load]);

  const totalEvents = useMemo(() => rows?.length ?? 0, [rows]);

  return (
    <div>
      <PageHeading
        eyebrow="Governance"
        title="Activity timeline"
        description="Every price change, void, discount and platform action across all tenants — who did it, when and why."
        actions={
          <Button variant="outline" icon="refresh" loading={loading && rows !== null} onClick={() => void load()}>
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
            <h2>Audit events</h2>
            <p>{rows === null ? "Loading…" : `${totalEvents} most recent events`}</p>
          </div>
        </div>
        <div className="section-card-body">
          <div className="filter-bar" style={{ marginBottom: 14 }}>
            <label className="field" style={{ margin: 0, minWidth: 200, flex: 1 }}>
              <span className="sr-only">Filter by tenant</span>
              <select className="select" value={restaurantId} onChange={(e) => setRestaurantId(e.target.value)}>
                <option value="">All tenants</option>
                {tenants.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="field" style={{ margin: 0, minWidth: 180, flex: 1 }}>
              <span className="sr-only">Filter by event type</span>
              <select className="select" value={action} onChange={(e) => setAction(e.target.value)}>
                {ACTIONS.map((a) => (
                  <option key={a.value} value={a.value}>
                    {a.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {loading && rows === null ? (
            <div className="stack">
              {[0, 1, 2, 3, 4].map((i) => (
                <Skeleton key={i} style={{ height: 54, borderRadius: 12 }} />
              ))}
            </div>
          ) : rows && rows.length === 0 ? (
            <EmptyState
              icon="clock"
              title="No matching activity"
              body="Try another tenant or event type. New actions are recorded as staff and platform admins make changes."
            />
          ) : (
            <div className="activity-list">
              {(rows ?? []).map((row) => (
                <div key={row.id} className="activity-row">
                  <span className="activity-ico" aria-hidden="true">
                    <Icon name="clock" size={16} />
                  </span>
                  <div className="activity-main">
                    <strong>
                      {actionLabel(row.action)}
                      {row.restaurant_name ? <span className="muted"> · {row.restaurant_name}</span> : null}
                    </strong>
                    <small>
                      {row.actor_name ?? "System"}
                      {row.actor_role ? ` (${row.actor_role.replace(/_/g, " ")})` : ""}
                      {row.entity_type ? ` · ${row.entity_type}` : ""}
                      {row.reason ? ` · ${row.reason}` : ""}
                    </small>
                    {row.after_json ? <span className="activity-detail">{summarize(row.after_json)}</span> : null}
                  </div>
                  <span className="activity-side">{formatDate(row.created_at, true)}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

function summarize(json: string): string {
  try {
    const value = JSON.parse(json);
    if (!value || typeof value !== "object") return "";
    return Object.entries(value as Record<string, unknown>)
      .slice(0, 4)
      .map(([k, v]) => {
        if (k.toLowerCase().includes("paise") && typeof v === "number") return `${k}: ${formatPaise(v)}`;
        const rendered = typeof v === "string" ? v : JSON.stringify(v);
        return `${k}: ${String(rendered).slice(0, 60)}`;
      })
      .join(" · ");
  } catch {
    return "";
  }
}
