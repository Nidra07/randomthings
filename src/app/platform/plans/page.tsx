"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Button, EmptyState, Notice, PageHeading, Sheet, Skeleton, StatusPill, formatPaise } from "@/components/ui";
import { pretty } from "@/components/platform/helpers";
import { api, messageFor } from "@/lib/client";

type Plan = {
  code: string;
  name: string;
  price_paise: number;
  features_json: string;
  active: number;
};

function parseFeatures(json: string): string[] {
  try {
    const value = JSON.parse(json);
    return Array.isArray(value) ? value.filter((f): f is string => typeof f === "string") : [];
  } catch {
    return [];
  }
}

export default function PlatformPlansPage() {
  const [plans, setPlans] = useState<Plan[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [editing, setEditing] = useState<Plan | null>(null);
  const [name, setName] = useState("");
  const [price, setPrice] = useState("");
  const [features, setFeatures] = useState("");
  const [active, setActive] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [toggling, setToggling] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setPlans(await api<Plan[]>("/platform/plans"));
      setError(null);
    } catch (err) {
      setError(messageFor(err));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function openEditor(plan: Plan) {
    setEditing(plan);
    setName(plan.name);
    setPrice(String(plan.price_paise / 100));
    setFeatures(parseFeatures(plan.features_json).join("\n"));
    setActive(Boolean(plan.active));
    setFormError(null);
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!editing) return;
    const rupees = Number(price);
    if (!Number.isFinite(rupees) || rupees < 0) {
      setFormError("Price must be 0 or more.");
      return;
    }
    const pricePaise = Math.round(rupees * 100);
    const list = features
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
    if (name.trim().length < 2) {
      setFormError("Plan name needs at least 2 characters.");
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      await api(`/platform/plans/${editing.code}`, {
        method: "PATCH",
        body: { name: name.trim(), pricePaise, features: list, active },
      });
      setNotice({ kind: "success", text: `${name.trim()} saved. The marketing pricing page now shows the new price.` });
      setEditing(null);
      await load();
    } catch (err) {
      setFormError(messageFor(err));
    } finally {
      setSaving(false);
    }
  }

  async function toggleActive(plan: Plan) {
    setToggling(plan.code);
    setNotice(null);
    try {
      await api(`/platform/plans/${plan.code}`, {
        method: "PATCH",
        body: { active: !plan.active },
      });
      setNotice({ kind: "success", text: `${plan.name} is now ${plan.active ? "hidden from" : "listed on"} the public pricing page.` });
      await load();
    } catch (err) {
      setNotice({ kind: "error", text: messageFor(err) });
    } finally {
      setToggling(null);
    }
  }

  return (
    <div>
      <PageHeading
        eyebrow="Commercial"
        title="Plans"
        description="Edit pricing, features and visibility. Changes apply straight to the public pricing page and new tenants."
      />
      {error ? (
        <div style={{ marginBottom: 16 }}>
          <Notice kind="error">{error}</Notice>
        </div>
      ) : null}
      {notice ? (
        <div style={{ marginBottom: 16 }}>
          <Notice kind={notice.kind}>{notice.text}</Notice>
        </div>
      ) : null}

      {plans === null && !error ? (
        <div className="plan-grid">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} style={{ height: 300, borderRadius: 18 }} />
          ))}
        </div>
      ) : plans && plans.length === 0 ? (
        <EmptyState icon="card" title="No plans configured" body="Plan records are seeded the first time the platform loads. Refresh to try again." />
      ) : (
        <div className="plan-grid">
          {(plans ?? []).map((plan) => (
            <article key={plan.code} className={plan.active ? "plan-card" : "plan-card plan-card-muted"}>
              <div className="cluster" style={{ justifyContent: "space-between" }}>
                <span className="eyebrow">{plan.code}</span>
                <StatusPill tone={plan.active ? "green" : "neutral"}>{plan.active ? "Listed" : "Hidden"}</StatusPill>
              </div>
              <h2 className="plan-name">{plan.name}</h2>
              <div className="plan-price">
                <strong>{formatPaise(plan.price_paise)}</strong>
                <span>/ month</span>
              </div>
              <ul className="plan-features">
                {parseFeatures(plan.features_json).map((f) => (
                  <li key={f}>{f}</li>
                ))}
                {parseFeatures(plan.features_json).length === 0 ? <li className="muted">No features listed</li> : null}
              </ul>
              <div className="cluster">
                <Button size="sm" icon="settings" onClick={() => openEditor(plan)}>
                  Edit plan
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  loading={toggling === plan.code}
                  onClick={() => void toggleActive(plan)}
                >
                  {plan.active ? "Hide" : "List publicly"}
                </Button>
              </div>
            </article>
          ))}
        </div>
      )}

      <Sheet
        open={Boolean(editing)}
        onClose={() => setEditing(null)}
        title={editing ? `Edit ${editing.name}` : "Edit plan"}
        eyebrow="Plan editor"
        footer={
          <div className="cluster" style={{ justifyContent: "flex-end" }}>
            <Button variant="ghost" onClick={() => setEditing(null)}>
              Cancel
            </Button>
            <Button type="submit" form="plan-form" loading={saving}>
              Save plan
            </Button>
          </div>
        }
      >
        <form id="plan-form" className="form-stack" onSubmit={save}>
          {formError ? <Notice kind="error">{formError}</Notice> : null}
          <label className="field">
            <span className="field-label">Plan name</span>
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} required />
          </label>
          <label className="field">
            <span className="field-label">Price per month (₹)</span>
            <input
              className="input"
              type="number"
              min={0}
              step="1"
              inputMode="decimal"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
              required
            />
            <span className="field-hint">Stored in paise; {price && Number(price) >= 0 ? formatPaise(Math.round(Number(price) * 100)) : "—"} per month.</span>
          </label>
          <label className="field">
            <span className="field-label">Features (one per line)</span>
            <textarea className="textarea" rows={6} value={features} onChange={(e) => setFeatures(e.target.value)} maxLength={1200} />
          </label>
          <label className="field">
            <span className="field-label">Visibility</span>
            <select className="select" value={active ? "1" : "0"} onChange={(e) => setActive(e.target.value === "1")}>
              <option value="1">Listed on public pricing</option>
              <option value="0">Hidden from new sign-ups</option>
            </select>
          </label>
          {editing ? <p className="field-hint" style={{ margin: 0 }}>Plan code: {editing.code} · {pretty(editing.active ? "active" : "inactive")}</p> : null}
        </form>
      </Sheet>
    </div>
  );
}
