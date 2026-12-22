"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Icon } from "@/components/icons";
import { Button, EmptyState, Notice, PageHeading, Sheet, Skeleton, StatusPill, cx, formatNumber, formatPaise } from "@/components/ui";
import { api, messageFor } from "@/lib/client";
import { can, useSession } from "@/components/app/session";

type Ingredient = {
  id: string;
  name: string;
  unit: "g" | "kg" | "ml" | "l" | "pcs";
  stock_qty: number;
  low_stock_threshold: number;
  cost_paise_per_unit: number;
  low_stock: boolean;
  stock_value_paise: number;
};

type AdjustResult = { balanceAfter: number; negative?: boolean };

const UNITS: Ingredient["unit"][] = ["g", "kg", "ml", "l", "pcs"];

type Draft = {
  name: string;
  unit: Ingredient["unit"];
  stockQty: string;
  lowStockThreshold: string;
  costRupees: string;
};

const EMPTY_DRAFT: Draft = { name: "", unit: "g", stockQty: "0", lowStockThreshold: "0", costRupees: "0" };

function qtyLabel(qty: number): string {
  return Number.isInteger(qty) ? formatNumber(qty) : qty.toFixed(2);
}

function numeric(value: string): number | null {
  const trimmed = value.trim();
  if (trimmed === "") return null;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : null;
}

export default function StockPage() {
  const session = useSession();
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: "success" | "error" | "warning"; text: string } | null>(null);
  const [query, setQuery] = useState("");
  const [onlyLow, setOnlyLow] = useState(false);

  const [adjusting, setAdjusting] = useState<Ingredient | null>(null);
  const [direction, setDirection] = useState<"add" | "remove">("add");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [adjustError, setAdjustError] = useState<string | null>(null);
  const [adjustingBusy, setAdjustingBusy] = useState(false);

  const [addingOpen, setAddingOpen] = useState(false);
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [addError, setAddError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const mayManage = can(session, "inventory.manage");

  const load = useCallback(async () => {
    try {
      const res = await api<Ingredient[]>("/ingredients");
      setIngredients(res);
      setError(null);
    } catch (err) {
      setError(messageFor(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const lowCount = useMemo(() => ingredients.filter((i) => i.low_stock).length, [ingredients]);
  const stockValue = useMemo(() => ingredients.reduce((sum, i) => sum + i.stock_value_paise, 0), [ingredients]);
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return ingredients.filter((i) => {
      if (onlyLow && !i.low_stock) return false;
      if (q && !i.name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [ingredients, onlyLow, query]);

  function openAdjust(item: Ingredient) {
    setAdjusting(item);
    setDirection("add");
    setAmount("");
    setNote("");
    setAdjustError(null);
  }

  async function submitAdjustPost(event: FormEvent) {
    event.preventDefault();
    if (!adjusting) return;
    setAdjustError(null);
    const qty = numeric(amount);
    if (qty === null || qty <= 0) {
      setAdjustError("Enter a quantity greater than zero.");
      return;
    }
    const delta = direction === "add" ? qty : -qty;
    setAdjustingBusy(true);
    try {
      const res = await api<AdjustResult>(`/ingredients/${adjusting.id}/adjust`, {
        method: "POST",
        body: { delta, note: note.trim() || undefined },
      });
      setNotice({
        kind: res.negative ? "warning" : "success",
        text: res.negative
          ? `${adjusting.name} went negative to ${qtyLabel(res.balanceAfter)} ${adjusting.unit}. Check the count.`
          : `${adjusting.name} is now ${qtyLabel(res.balanceAfter)} ${adjusting.unit}.`,
      });
      setAdjusting(null);
      await load();
    } catch (err) {
      setAdjustError(messageFor(err));
    } finally {
      setAdjustingBusy(false);
    }
  }

  async function submitAdd(event: FormEvent) {
    event.preventDefault();
    setAddError(null);
    if (!draft.name.trim()) {
      setAddError("Give the ingredient a name.");
      return;
    }
    const stockQty = numeric(draft.stockQty) ?? 0;
    const threshold = numeric(draft.lowStockThreshold) ?? 0;
    const costRupees = numeric(draft.costRupees) ?? 0;
    if (stockQty < 0 || threshold < 0 || costRupees < 0) {
      setAddError("Quantities and cost cannot be negative.");
      return;
    }
    setAdding(true);
    try {
      await api("/ingredients", {
        method: "POST",
        body: {
          name: draft.name.trim(),
          unit: draft.unit,
          stockQty,
          lowStockThreshold: threshold,
          costPaisePerUnit: Math.round(costRupees * 100),
        },
      });
      setNotice({ kind: "success", text: `${draft.name.trim()} added to stock.` });
      setAddingOpen(false);
      setDraft(EMPTY_DRAFT);
      await load();
    } catch (err) {
      setAddError(messageFor(err));
    } finally {
      setAdding(false);
    }
  }

  return (
    <>
      <PageHeading
        eyebrow="Inventory"
        title="The stock room"
        description="Counts drop automatically as orders fire through recipes. Log deliveries and wastage here so the numbers stay honest."
        actions={
          mayManage ? (
            <Button icon="plus" onClick={() => setAddingOpen(true)}>
              Add ingredient
            </Button>
          ) : null
        }
      />

      {notice ? (
        <Notice kind={notice.kind} onClose={() => setNotice(null)}>
          {notice.text}
        </Notice>
      ) : null}
      {error ? (
        <Notice kind="error" onClose={() => setError(null)}>
          {error}
        </Notice>
      ) : null}
      {!mayManage ? <Notice kind="info">Your role can view stock but cannot adjust it.</Notice> : null}

      <div className="stock-summary">
        <div className="stock-stat">
          <span>Ingredients tracked</span>
          <strong className="tnum">{ingredients.length}</strong>
        </div>
        <div className={cx("stock-stat", lowCount > 0 && "warn")}>
          <span>At or below reorder level</span>
          <strong className="tnum">{lowCount}</strong>
        </div>
        <div className="stock-stat">
          <span>Stock value on hand</span>
          <strong className="tnum">{formatPaise(stockValue)}</strong>
        </div>
      </div>

      <div className="kds-toolbar">
        <label className="search-box">
          <Icon name="search" size={18} />
          <input className="input" type="search" placeholder="Search ingredients" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
        <div className="segmented" role="group" aria-label="Stock filter">
          <button type="button" className={cx("seg-btn", !onlyLow && "active")} onClick={() => setOnlyLow(false)}>
            All
          </button>
          <button type="button" className={cx("seg-btn", onlyLow && "active")} onClick={() => setOnlyLow(true)}>
            Low stock ({lowCount})
          </button>
        </div>
      </div>

      {loading ? (
        <div className="menu-admin-list">
          {[0, 1, 2, 3].map((n) => (
            <Skeleton key={n} className="menu-admin-skeleton" />
          ))}
        </div>
      ) : visible.length === 0 ? (
        <EmptyState
          icon="package"
          title={ingredients.length === 0 ? "No ingredients tracked yet" : onlyLow ? "Nothing is running low" : "No ingredients match"}
          body={
            ingredients.length === 0
              ? "Add ingredients to track stock, reorder levels and wastage."
              : onlyLow
                ? "Every ingredient is above its reorder level."
                : "Try another name."
          }
        />
      ) : (
        <div className="menu-admin-list">
          {visible.map((item) => (
            <article key={item.id} className={cx("menu-admin-row stock-row", item.low_stock && "low")}>
              <div className="menu-admin-main">
                <h3>{item.name}</h3>
                <p>
                  Reorder at {qtyLabel(item.low_stock_threshold)} {item.unit} · {formatPaise(item.cost_paise_per_unit)} / {item.unit}
                </p>
              </div>
              <span className="stock-qty tnum">
                {qtyLabel(item.stock_qty)} <small>{item.unit}</small>
              </span>
              <span className="menu-admin-price tnum">{formatPaise(item.stock_value_paise)}</span>
              {item.low_stock ? <StatusPill tone="amber">Low</StatusPill> : null}
              <Button size="sm" variant="outline" disabled={!mayManage} onClick={() => openAdjust(item)}>
                Adjust
              </Button>
            </article>
          ))}
        </div>
      )}

      <Sheet
        open={Boolean(adjusting)}
        onClose={() => setAdjusting(null)}
        eyebrow={adjusting ? `On hand: ${qtyLabel(adjusting.stock_qty)} ${adjusting.unit}` : "Adjust stock"}
        title={adjusting ? adjusting.name : "Adjust stock"}
        footer={
          <Button type="submit" form="stock-adjust-form" loading={adjustingBusy}>
            Record {direction === "add" ? "addition" : "reduction"}
          </Button>
        }
      >
        <form id="stock-adjust-form" className="form-stack" onSubmit={adjusting ? submitAdjustPost : undefined} noValidate>
          {adjustError ? <Notice kind="error">{adjustError}</Notice> : null}
          <div className="segmented" role="group" aria-label="Adjustment direction">
            <button type="button" className={cx("seg-btn", direction === "add" && "active")} onClick={() => setDirection("add")}>
              Add stock
            </button>
            <button type="button" className={cx("seg-btn", direction === "remove" && "active")} onClick={() => setDirection("remove")}>
              Reduce stock
            </button>
          </div>
          <label className="field">
            <span className="field-label">Quantity ({adjusting?.unit ?? ""})</span>
            <input
              className="input tnum"
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder={direction === "add" ? "Delivery received, e.g. 500" : "Wastage or correction, e.g. 100"}
            />
          </label>
          <label className="field">
            <span className="field-label">Note (optional)</span>
            <input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Morning delivery from Nandini" />
          </label>
          <p className="field-hint">Every adjustment is written to the stock ledger and audit log.</p>
        </form>
      </Sheet>

      <Sheet
        open={addingOpen}
        onClose={() => setAddingOpen(false)}
        eyebrow="New ingredient"
        title="Add to stock"
        footer={
          <Button type="submit" form="stock-add-form" loading={adding}>
            Add ingredient
          </Button>
        }
      >
        <form id="stock-add-form" className="form-stack" onSubmit={submitAdd} noValidate>
          {addError ? <Notice kind="error">{addError}</Notice> : null}
          <label className="field">
            <span className="field-label">Name</span>
            <input className="input" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="e.g. Paneer" />
          </label>
          <div className="form-grid-2">
            <label className="field">
              <span className="field-label">Unit</span>
              <select className="input" value={draft.unit} onChange={(e) => setDraft({ ...draft, unit: e.target.value as Ingredient["unit"] })}>
                {UNITS.map((unit) => (
                  <option key={unit} value={unit}>
                    {unit}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span className="field-label">Opening stock</span>
              <input
                className="input tnum"
                inputMode="decimal"
                value={draft.stockQty}
                onChange={(e) => setDraft({ ...draft, stockQty: e.target.value })}
              />
            </label>
          </div>
          <div className="form-grid-2">
            <label className="field">
              <span className="field-label">Reorder level</span>
              <input
                className="input tnum"
                inputMode="decimal"
                value={draft.lowStockThreshold}
                onChange={(e) => setDraft({ ...draft, lowStockThreshold: e.target.value })}
              />
            </label>
            <label className="field">
              <span className="field-label">Cost per unit (₹)</span>
              <input
                className="input tnum"
                inputMode="decimal"
                value={draft.costRupees}
                onChange={(e) => setDraft({ ...draft, costRupees: e.target.value })}
              />
            </label>
          </div>
        </form>
      </Sheet>
    </>
  );
}
