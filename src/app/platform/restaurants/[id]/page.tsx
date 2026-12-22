"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Icon } from "@/components/icons";
import { Button, EmptyState, Notice, PageHeading, Skeleton, StatusPill, formatDate, formatPaise, plainDate } from "@/components/ui";
import { actionLabel, pretty, restaurantStatusTone, subscriptionTone } from "@/components/platform/helpers";
import { api, messageFor } from "@/lib/client";

type Restaurant = {
  id: string;
  name: string;
  slug: string;
  legal_name: string | null;
  status: string;
  city: string | null;
  state: string | null;
  phone: string | null;
  email: string | null;
  created_at: string;
  updated_at: string;
};

type Subscription = {
  id: string;
  plan_code: string;
  status: string;
  trial_ends_at: string | null;
  current_period_start: string | null;
  current_period_end: string | null;
};

type Invoice = {
  id: string;
  number: string;
  amount_paise: number;
  status: string;
  issued_at: string;
  paid_at: string | null;
};

type Staff = { role: string; active: number; name: string; email: string | null; phone: string | null };
type Outlet = { id: string; name: string; code: string | null; is_default: number };
type ActivityRow = {
  id: string;
  action: string;
  entity_type: string | null;
  actor_name: string | null;
  actor_role: string | null;
  reason: string | null;
  created_at: string;
};

type Detail = {
  restaurant: Restaurant;
  outlets: Outlet[];
  subscription: Subscription | null;
  staff: Staff[];
  stats: { orders: number; bills: number; gmv_paise: number; menu_items: number };
  invoices: Invoice[];
};

type Plan = { code: string; name: string; price_paise: number; active: number };

function dateInput(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toISOString().slice(0, 10);
}

function toIsoDate(value: string): string | undefined {
  if (!value) return undefined;
  const d = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime())) return undefined;
  return d.toISOString();
}

export default function PlatformRestaurantDetailPage() {
  const params = useParams<{ id: string }>();
  const id = params?.id ?? "";

  const [detail, setDetail] = useState<Detail | null>(null);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [activity, setActivity] = useState<ActivityRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: "success" | "error"; text: string } | null>(null);

  const [statusDraft, setStatusDraft] = useState("active");
  const [reason, setReason] = useState("");
  const [savingStatus, setSavingStatus] = useState(false);

  const [renewPlan, setRenewPlan] = useState("growth");
  const [renewMonths, setRenewMonths] = useState("1");
  const [renewing, setRenewing] = useState(false);

  const [subPlan, setSubPlan] = useState("growth");
  const [subStatus, setSubStatus] = useState("trial");
  const [trialEnd, setTrialEnd] = useState("");
  const [periodEnd, setPeriodEnd] = useState("");
  const [savingSub, setSavingSub] = useState(false);

  const load = useCallback(async () => {
    if (!id) return;
    try {
      const [d, p, a] = await Promise.all([
        api<Detail>(`/platform/restaurants/${id}`),
        api<Plan[]>("/platform/plans"),
        api<ActivityRow[]>(`/platform/activity?restaurantId=${encodeURIComponent(id)}&limit=25`),
      ]);
      setDetail(d);
      setPlans(p);
      setActivity(a);
      setStatusDraft(d.restaurant.status);
      setSubPlan(d.subscription?.plan_code ?? "growth");
      setSubStatus(d.subscription?.status ?? "trial");
      setTrialEnd(dateInput(d.subscription?.trial_ends_at));
      setPeriodEnd(dateInput(d.subscription?.current_period_end));
      setRenewPlan(d.subscription?.plan_code ?? "growth");
      setError(null);
    } catch (err) {
      setError(messageFor(err));
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  const activePlans = useMemo(() => plans.filter((p) => p.active), [plans]);

  async function changeStatus(event: FormEvent) {
    event.preventDefault();
    if (!detail) return;
    setSavingStatus(true);
    setNotice(null);
    try {
      await api(`/platform/restaurants/${id}`, {
        method: "PATCH",
        body: { status: statusDraft, reason: reason.trim() || undefined },
      });
      setReason("");
      setNotice({ kind: "success", text: `Account status set to ${pretty(statusDraft).toLowerCase()}.` });
      await load();
    } catch (err) {
      setNotice({ kind: "error", text: messageFor(err) });
    } finally {
      setSavingStatus(false);
    }
  }

  async function renew(event: FormEvent) {
    event.preventDefault();
    const months = Number(renewMonths);
    if (!Number.isInteger(months) || months < 1 || months > 36) {
      setNotice({ kind: "error", text: "Renewal must be between 1 and 36 months." });
      return;
    }
    setRenewing(true);
    setNotice(null);
    try {
      const res = await api<{ invoice: Invoice }>(`/platform/restaurants/${id}/subscription/invoice`, {
        method: "POST",
        body: { planCode: renewPlan, months },
      });
      setNotice({ kind: "success", text: `Invoice ${res.invoice.number} issued for ${formatPaise(res.invoice.amount_paise)}.` });
      await load();
    } catch (err) {
      setNotice({ kind: "error", text: messageFor(err) });
    } finally {
      setRenewing(false);
    }
  }

  async function saveSubscription(event: FormEvent) {
    event.preventDefault();
    setSavingSub(true);
    setNotice(null);
    try {
      await api(`/platform/restaurants/${id}/subscription`, {
        method: "PATCH",
        body: {
          planCode: subPlan,
          status: subStatus,
          trialEndsAt: toIsoDate(trialEnd),
          currentPeriodEnd: toIsoDate(periodEnd),
        },
      });
      setNotice({ kind: "success", text: "Subscription updated." });
      await load();
    } catch (err) {
      setNotice({ kind: "error", text: messageFor(err) });
    } finally {
      setSavingSub(false);
    }
  }

  if (loading) {
    return (
      <div>
        <PageHeading eyebrow="Tenant" title="Loading tenant…" />
        <div className="stat-grid">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} style={{ height: 120, borderRadius: 18 }} />
          ))}
        </div>
        <Skeleton style={{ height: 280, borderRadius: 18, marginTop: 18 }} />
      </div>
    );
  }

  if (error || !detail) {
    return (
      <div>
        <PageHeading eyebrow="Tenant" title="Tenant unavailable" />
        <Notice kind="error">{error ?? "Restaurant not found."}</Notice>
        <div style={{ marginTop: 16 }}>
          <Link href="/platform/restaurants" className="btn btn-outline">
            <Icon name="chevron-left" size={16} /> Back to tenants
          </Link>
        </div>
      </div>
    );
  }

  const { restaurant, subscription, invoices, outlets, staff, stats } = detail;

  return (
    <div>
      <div style={{ marginBottom: 10 }}>
        <Link href="/platform/restaurants" className="btn btn-ghost btn-sm">
          <Icon name="chevron-left" size={16} /> All tenants
        </Link>
      </div>
      <PageHeading
        eyebrow="Tenant detail"
        title={restaurant.name}
        description={`/${restaurant.slug}${restaurant.city ? ` · ${restaurant.city}` : ""}${restaurant.phone ? ` · ${restaurant.phone}` : ""} · joined ${formatDate(restaurant.created_at)}`}
        actions={
          <div className="cluster">
            <StatusPill tone={restaurantStatusTone(restaurant.status)}>{pretty(restaurant.status)}</StatusPill>
            <StatusPill tone={subscriptionTone(subscription?.status)}>{pretty(subscription?.status, "No subscription")}</StatusPill>
          </div>
        }
      />

      {notice ? (
        <div style={{ marginBottom: 16 }}>
          <Notice kind={notice.kind}>{notice.text}</Notice>
        </div>
      ) : null}

      <div className="stat-grid">
        <div className="stat-card">
          <span className="stat-label">Orders</span>
          <strong className="stat-value tnum">{stats.orders}</strong>
          <span className="stat-sub">
            {stats.bills} {stats.bills === 1 ? "bill" : "bills"} raised
          </span>
        </div>
        <div className="stat-card stat-card-accent">
          <span className="stat-label">Paid GMV</span>
          <strong className="stat-value tnum">{formatPaise(stats.gmv_paise)}</strong>
          <span className="stat-sub">Across all paid bills</span>
        </div>
        <div className="stat-card">
          <span className="stat-label">Outlets</span>
          <strong className="stat-value tnum">{outlets.length}</strong>
          <span className="stat-sub">{outlets.map((o) => o.name).join(", ") || "No outlets yet"}</span>
        </div>
        <div className="stat-card">
          <span className="stat-label">Menu items</span>
          <strong className="stat-value tnum">{stats.menu_items}</strong>
          <span className="stat-sub">
            {staff.length} {staff.length === 1 ? "team member" : "team members"}
          </span>
        </div>
      </div>

      <div className="dash-grid" style={{ marginTop: 18 }}>
        <div className="stack">
          <section className="section-card">
            <div className="section-card-head">
              <div>
                <h2>Subscription and renewal</h2>
                <p>
                  {subscription
                    ? `${pretty(subscription.plan_code)} plan · ${pretty(subscription.status)} · ${
                        subscription.status === "trial"
                          ? `trial ends ${formatDate(subscription.trial_ends_at)}`
                          : `renews ${formatDate(subscription.current_period_end)}`
                      }`
                    : "No subscription record yet. Renewing creates one and activates the tenant."}
                </p>
              </div>
            </div>
            <div className="section-card-body">
              {subscription ? (
                <form className="form-stack" onSubmit={saveSubscription}>
                  <div className="form-grid-2">
                    <label className="field">
                      <span className="field-label">Plan</span>
                      <select className="select" value={subPlan} onChange={(e) => setSubPlan(e.target.value)}>
                        {(plans.length > 0 ? plans : [{ code: "starter", name: "Starter", price_paise: 0, active: 1 }]).map((p) => (
                          <option key={p.code} value={p.code}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="field">
                      <span className="field-label">Status</span>
                      <select className="select" value={subStatus} onChange={(e) => setSubStatus(e.target.value)}>
                        {["trial", "active", "past_due", "cancelled"].map((s) => (
                          <option key={s} value={s}>
                            {pretty(s)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="field">
                      <span className="field-label">Trial ends</span>
                      <input className="input" type="date" value={trialEnd} onChange={(e) => setTrialEnd(e.target.value)} />
                    </label>
                    <label className="field">
                      <span className="field-label">Current period ends</span>
                      <input className="input" type="date" value={periodEnd} onChange={(e) => setPeriodEnd(e.target.value)} />
                    </label>
                  </div>
                  <div>
                    <Button type="submit" variant="outline" loading={savingSub}>
                      Save subscription
                    </Button>
                  </div>
                </form>
              ) : null}

              <div style={{ borderTop: "1px solid var(--border)", margin: "18px 0" }} />

              <form className="form-stack" onSubmit={renew}>
                <p className="field-hint" style={{ margin: 0 }}>
                  Issue a renewal invoice and extend the billing period. The tenant is marked active straight away.
                </p>
                <div className="form-grid-2">
                  <label className="field">
                    <span className="field-label">Renewal plan</span>
                    <select className="select" value={renewPlan} onChange={(e) => setRenewPlan(e.target.value)}>
                      {(activePlans.length > 0 ? activePlans : plans).map((p) => (
                        <option key={p.code} value={p.code}>
                          {p.name} · {formatPaise(p.price_paise)}/mo
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="field">
                    <span className="field-label">Months</span>
                    <input
                      className="input"
                      type="number"
                      min={1}
                      max={36}
                      inputMode="numeric"
                      value={renewMonths}
                      onChange={(e) => setRenewMonths(e.target.value)}
                    />
                  </label>
                </div>
                <div>
                  <Button type="submit" icon="receipt" loading={renewing}>
                    Issue renewal invoice
                  </Button>
                </div>
              </form>
            </div>
          </section>

          <section className="section-card">
            <div className="section-card-head">
              <div>
                <h2>Invoice history</h2>
                <p>Subscription invoices issued to this tenant</p>
              </div>
            </div>
            <div className="section-card-body">
              {invoices.length === 0 ? (
                <EmptyState icon="receipt" title="No invoices yet" body="Renewal invoices you issue appear here with number, amount and paid date." />
              ) : (
                <div className="table-scroll">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Invoice</th>
                        <th>Issued</th>
                        <th>Paid</th>
                        <th>Status</th>
                        <th>Amount</th>
                      </tr>
                    </thead>
                    <tbody>
                      {invoices.map((inv) => (
                        <tr key={inv.id}>
                          <td>
                            <strong className="cell-strong">{inv.number}</strong>
                          </td>
                          <td>{plainDate(inv.issued_at)}</td>
                          <td>{inv.paid_at ? plainDate(inv.paid_at) : "—"}</td>
                          <td>
                            <StatusPill tone={inv.status === "paid" ? "green" : inv.status === "void" ? "red" : "amber"}>{pretty(inv.status)}</StatusPill>
                          </td>
                          <td className="tnum">{formatPaise(inv.amount_paise)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </section>

          <section className="section-card">
            <div className="section-card-head">
              <div>
                <h2>Activity</h2>
                <p>Audit trail for this tenant</p>
              </div>
            </div>
            <div className="section-card-body">
              {activity.length === 0 ? (
                <EmptyState icon="clock" title="No activity recorded" body="Status changes, renewals and price edits for this tenant will show up here." />
              ) : (
                <div className="activity-list">
                  {activity.map((a) => (
                    <div key={a.id} className="activity-row">
                      <span className="activity-ico" aria-hidden="true">
                        <Icon name="clock" size={16} />
                      </span>
                      <div className="activity-main">
                        <strong>{actionLabel(a.action)}</strong>
                        <small>
                          {a.actor_name ?? "System"}
                          {a.actor_role ? ` (${pretty(a.actor_role)})` : ""}
                          {a.reason ? ` · ${a.reason}` : ""}
                        </small>
                      </div>
                      <span className="activity-side">{formatDate(a.created_at, true)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        </div>

        <div className="stack">
          <section className="section-card">
            <div className="section-card-head">
              <div>
                <h2>Account status</h2>
                <p>Controls whether staff can take orders and bills</p>
              </div>
            </div>
            <div className="section-card-body">
              <form className="form-stack" onSubmit={changeStatus}>
                <label className="field">
                  <span className="field-label">Status</span>
                  <select className="select" value={statusDraft} onChange={(e) => setStatusDraft(e.target.value)}>
                    <option value="active">Active</option>
                    <option value="read_only">Read only</option>
                    <option value="suspended">Suspended</option>
                  </select>
                </label>
                <label className="field">
                  <span className="field-label">Reason (shared with tenant)</span>
                  <textarea
                    className="textarea"
                    rows={3}
                    maxLength={300}
                    placeholder="e.g. Payment overdue, account paused until settled"
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  />
                </label>
                <div>
                  <Button
                    type="submit"
                    variant={statusDraft === "suspended" ? "danger" : "primary"}
                    loading={savingStatus}
                    disabled={statusDraft === restaurant.status && !reason.trim()}
                  >
                    Update status
                  </Button>
                </div>
              </form>
            </div>
          </section>

          <section className="section-card">
            <div className="section-card-head">
              <div>
                <h2>Outlets</h2>
                <p>{outlets.length} locations</p>
              </div>
            </div>
            <div className="section-card-body">
              {outlets.length === 0 ? (
                <EmptyState icon="building" title="No outlets" body="This tenant has not created a location yet." />
              ) : (
                <div className="activity-list">
                  {outlets.map((o) => (
                    <div key={o.id} className="activity-row">
                      <div className="activity-main">
                        <strong>{o.name}</strong>
                        <small>{o.code ?? "No code"}</small>
                      </div>
                      {o.is_default ? <StatusPill tone="green">Default</StatusPill> : null}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>

          <section className="section-card">
            <div className="section-card-head">
              <div>
                <h2>Team</h2>
                <p>{staff.length} memberships</p>
              </div>
            </div>
            <div className="section-card-body">
              {staff.length === 0 ? (
                <EmptyState icon="users" title="No staff yet" body="Team members appear here once they join the restaurant." />
              ) : (
                <div className="activity-list">
                  {staff.map((s, idx) => (
                    <div key={`${s.email ?? s.phone ?? idx}`} className="activity-row">
                      <div className="activity-main">
                        <strong>{s.name}</strong>
                        <small>{s.email ?? s.phone ?? "No contact"}</small>
                      </div>
                      <span className="activity-side">
                        <StatusPill tone={s.active ? "green" : "neutral"}>{pretty(s.role)}</StatusPill>
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
