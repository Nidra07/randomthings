"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Button, EmptyState, Notice, PageHeading, Skeleton, formatDate, formatPaise } from "@/components/ui";
import { api, messageFor } from "@/lib/client";

type Expense = {
  id: string;
  restaurant_id: string | null;
  category: string;
  description: string;
  amount_paise: number;
  spent_at: string;
  created_at: string;
};

type Tenant = { id: string; name: string };

function todayInput(): string {
  return new Date().toISOString().slice(0, 10);
}

export default function PlatformExpensesPage() {
  const [items, setItems] = useState<Expense[] | null>(null);
  const [tenants, setTenants] = useState<Tenant[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [category, setCategory] = useState("");
  const [description, setDescription] = useState("");
  const [amount, setAmount] = useState("");
  const [spentAt, setSpentAt] = useState(todayInput());
  const [restaurantId, setRestaurantId] = useState("");
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);

  useEffect(() => {
    api<{ restaurants: Tenant[] }>("/platform/overview")
      .then((res) => setTenants(res.restaurants.map((r) => ({ id: r.id, name: r.name }))))
      .catch(() => undefined);
  }, []);

  const load = useCallback(async () => {
    try {
      const qs = new URLSearchParams();
      if (from) qs.set("from", from);
      if (to) qs.set("to", `${to}T23:59:59.999Z`);
      const q = qs.toString();
      setItems(await api<Expense[]>(`/platform/expenses${q ? `?${q}` : ""}`));
      setError(null);
    } catch (err) {
      setError(messageFor(err));
    }
  }, [from, to]);

  useEffect(() => {
    void load();
  }, [load]);

  const tenantName = useMemo(() => new Map(tenants.map((t) => [t.id, t.name])), [tenants]);
  const total = useMemo(() => (items ?? []).reduce((sum, e) => sum + e.amount_paise, 0), [items]);
  const byCategory = useMemo(() => {
    const map = new Map<string, number>();
    for (const e of items ?? []) map.set(e.category, (map.get(e.category) ?? 0) + e.amount_paise);
    return [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);
  }, [items]);

  async function addExpense(event: FormEvent) {
    event.preventDefault();
    const rupees = Number(amount);
    if (!category.trim()) {
      setNotice({ kind: "error", text: "Category is required." });
      return;
    }
    if (!Number.isFinite(rupees) || rupees <= 0) {
      setNotice({ kind: "error", text: "Amount must be greater than zero." });
      return;
    }
    setSaving(true);
    setNotice(null);
    try {
      await api("/platform/expenses", {
        method: "POST",
        body: {
          category: category.trim(),
          description: description.trim(),
          amountPaise: Math.round(rupees * 100),
          spentAt: spentAt || undefined,
          restaurantId: restaurantId || null,
        },
      });
      setNotice({ kind: "success", text: "Expense recorded." });
      setCategory("");
      setDescription("");
      setAmount("");
      setRestaurantId("");
      await load();
    } catch (err) {
      setNotice({ kind: "error", text: messageFor(err) });
    } finally {
      setSaving(false);
    }
  }

  async function remove(item: Expense) {
    setDeleting(item.id);
    setNotice(null);
    try {
      await api(`/platform/expenses/${item.id}`, { method: "DELETE" });
      setNotice({ kind: "success", text: "Expense deleted." });
      await load();
    } catch (err) {
      setNotice({ kind: "error", text: messageFor(err) });
    } finally {
      setDeleting(null);
    }
  }

  return (
    <div>
      <PageHeading
        eyebrow="Finance"
        title="Platform expenses"
        description="Track hosting, tooling and operations spend, and attribute it to a tenant when it is rechargeable."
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

      <div className="stat-grid">
        <div className="stat-card stat-card-accent">
          <span className="stat-label">Total in view</span>
          <strong className="stat-value tnum">{formatPaise(total)}</strong>
          <span className="stat-sub">{items ? `${items.length} entries` : "Loading…"}</span>
        </div>
        {byCategory.map(([cat, sum]) => (
          <div key={cat} className="stat-card">
            <span className="stat-label">{cat}</span>
            <strong className="stat-value tnum">{formatPaise(sum)}</strong>
            <span className="stat-sub">Top category</span>
          </div>
        ))}
      </div>

      <div className="dash-grid" style={{ marginTop: 18 }}>
        <section className="section-card">
          <div className="section-card-head">
            <div>
              <h2>Expense ledger</h2>
              <p>Filter by date, newest first</p>
            </div>
          </div>
          <div className="section-card-body">
            <div className="form-grid-2" style={{ marginBottom: 14 }}>
              <label className="field">
                <span className="field-label">From</span>
                <input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
              </label>
              <label className="field">
                <span className="field-label">To</span>
                <input className="input" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
              </label>
            </div>
            {items === null ? (
              <div className="stack">
                {[0, 1, 2].map((i) => (
                  <Skeleton key={i} style={{ height: 54, borderRadius: 12 }} />
                ))}
              </div>
            ) : items.length === 0 ? (
              <EmptyState
                icon="receipt"
                title="No expenses recorded"
                body={from || to ? "No entries fall in that date range. Widen the dates or clear the filter." : "Record your first platform cost on the right to start tracking spend."}
              />
            ) : (
              <div className="table-scroll">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Category</th>
                      <th>Description</th>
                      <th>Tenant</th>
                      <th>Amount</th>
                      <th aria-label="Actions" />
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((e) => (
                      <tr key={e.id}>
                        <td>{formatDate(e.spent_at)}</td>
                        <td>
                          <strong className="cell-strong">{e.category}</strong>
                        </td>
                        <td className="cell-sub">{e.description || "—"}</td>
                        <td className="cell-sub">{e.restaurant_id ? tenantName.get(e.restaurant_id) ?? "Unknown tenant" : "Platform"}</td>
                        <td className="tnum">{formatPaise(e.amount_paise)}</td>
                        <td>
                          <Button
                            variant="ghost"
                            size="sm"
                            icon="x"
                            loading={deleting === e.id}
                            onClick={() => void remove(e)}
                            aria-label={`Delete ${e.category} expense`}
                          >
                            Delete
                          </Button>
                        </td>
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
              <h2>Record an expense</h2>
              <p>Amounts are entered in rupees and stored in paise</p>
            </div>
          </div>
          <div className="section-card-body">
            <form className="form-stack" onSubmit={addExpense}>
              <label className="field">
                <span className="field-label">Category</span>
                <input
                  className="input"
                  placeholder="e.g. Hosting, SMS credits, Support"
                  maxLength={60}
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  required
                />
              </label>
              <div className="form-grid-2">
                <label className="field">
                  <span className="field-label">Amount (₹)</span>
                  <input
                    className="input"
                    type="number"
                    min={0.01}
                    step="0.01"
                    inputMode="decimal"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    required
                  />
                </label>
                <label className="field">
                  <span className="field-label">Date</span>
                  <input className="input" type="date" value={spentAt} onChange={(e) => setSpentAt(e.target.value)} />
                </label>
              </div>
              <label className="field">
                <span className="field-label">Tenant (optional)</span>
                <select className="select" value={restaurantId} onChange={(e) => setRestaurantId(e.target.value)}>
                  <option value="">Platform-wide</option>
                  {tenants.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span className="field-label">Description</span>
                <textarea
                  className="textarea"
                  rows={3}
                  maxLength={500}
                  placeholder="Invoice number, vendor or note"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                />
              </label>
              <div>
                <Button type="submit" icon="plus" loading={saving}>
                  Add expense
                </Button>
              </div>
            </form>
          </div>
        </section>
      </div>
    </div>
  );
}
