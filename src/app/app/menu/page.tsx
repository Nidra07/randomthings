"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Icon } from "@/components/icons";
import { Button, EmptyState, Notice, PageHeading, Sheet, Skeleton, StatusPill, cx, formatPaise } from "@/components/ui";
import { api, messageFor } from "@/lib/client";
import { can, useSession } from "@/components/app/session";

type Category = { id: string; name: string; sort_order: number };

type MenuItem = {
  id: string;
  name: string;
  description: string;
  category_id: string | null;
  category_name: string | null;
  price_paise: number;
  effective_price_paise: number;
  tax_rate_bps: number | null;
  kind: "veg" | "nonveg" | "egg" | "other";
  available: number;
  effective_available: number;
  station_id: string | null;
  station_name: string | null;
  prep_minutes: number | null;
};

type Station = { id: string; name: string; kind: string };

const KIND_LABEL: Record<string, string> = { veg: "Veg", nonveg: "Non-veg", egg: "Egg", other: "Other" };

type Draft = {
  id: string | null;
  name: string;
  description: string;
  categoryId: string;
  priceRupees: string;
  kind: "veg" | "nonveg" | "egg" | "other";
  stationId: string;
  prepMinutes: string;
  available: boolean;
};

const EMPTY_DRAFT: Draft = {
  id: null,
  name: "",
  description: "",
  categoryId: "",
  priceRupees: "",
  kind: "veg",
  stationId: "",
  prepMinutes: "10",
  available: true,
};

function draftFromItem(item: MenuItem): Draft {
  return {
    id: item.id,
    name: item.name,
    description: item.description ?? "",
    categoryId: item.category_id ?? "",
    priceRupees: (item.effective_price_paise / 100).toFixed(2).replace(/\.00$/, ""),
    kind: item.kind,
    stationId: item.station_id ?? "",
    prepMinutes: String(item.prep_minutes ?? 10),
    available: Boolean(item.effective_available),
  };
}

function rupeesToPaise(value: string): number | null {
  const cleaned = value.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  return Math.round(Number(cleaned) * 100);
}

export default function MenuPage() {
  const session = useSession();
  const [categories, setCategories] = useState<Category[]>([]);
  const [items, setItems] = useState<MenuItem[]>([]);
  const [stations, setStations] = useState<Station[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [query, setQuery] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [sheetOpen, setSheetOpen] = useState(false);
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [newCategory, setNewCategory] = useState("");
  const [addingCategory, setAddingCategory] = useState(false);

  const mayManage = can(session, "menu.manage");

  const load = useCallback(async () => {
    try {
      const res = await api<{ categories: Category[]; items: MenuItem[]; stations: Station[] }>("/menu");
      setCategories(res.categories);
      setItems(res.items);
      setStations(res.stations);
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

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((item) => {
      if (categoryId && item.category_id !== categoryId) return false;
      if (q && !`${item.name} ${item.description ?? ""}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [items, categoryId, query]);

  const unavailableCount = useMemo(() => items.filter((i) => !i.effective_available).length, [items]);

  function openCreate() {
    setDraft({ ...EMPTY_DRAFT, categoryId: categoryId || categories[0]?.id || "", stationId: stations[0]?.id || "" });
    setFormError(null);
    setSheetOpen(true);
  }

  function openEdit(item: MenuItem) {
    setDraft(draftFromItem(item));
    setFormError(null);
    setSheetOpen(true);
  }

  async function toggleAvailable(item: MenuItem) {
    setTogglingId(item.id);
    setNotice(null);
    try {
      await api(`/menu/items/${item.id}`, { method: "PATCH", body: { available: !item.effective_available } });
      setItems((prev) =>
        prev.map((i) => (i.id === item.id ? { ...i, available: item.effective_available ? 0 : 1, effective_available: item.effective_available ? 0 : 1 } : i))
      );
    } catch (err) {
      setNotice({ kind: "error", text: messageFor(err) });
    } finally {
      setTogglingId(null);
    }
  }

  async function addCategory() {
    const name = newCategory.trim();
    if (!name) return;
    setAddingCategory(true);
    setFormError(null);
    try {
      const created = await api<Category>("/menu/categories", { method: "POST", body: { name, sortOrder: categories.length } });
      setCategories((prev) => [...prev, created]);
      setDraft((d) => ({ ...d, categoryId: created.id }));
      setNewCategory("");
    } catch (err) {
      setFormError(messageFor(err));
    } finally {
      setAddingCategory(false);
    }
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    setFormError(null);
    const pricePaise = rupeesToPaise(draft.priceRupees);
    if (!draft.name.trim()) {
      setFormError("Give the dish a name.");
      return;
    }
    if (pricePaise === null) {
      setFormError("Enter the price in rupees, for example 240 or 149.50.");
      return;
    }
    const prep = Number(draft.prepMinutes);
    if (!Number.isInteger(prep) || prep < 0 || prep > 240) {
      setFormError("Prep time must be a whole number of minutes between 0 and 240.");
      return;
    }
    const body = {
      name: draft.name.trim(),
      description: draft.description.trim(),
      categoryId: draft.categoryId || null,
      pricePaise,
      kind: draft.kind,
      stationId: draft.stationId || null,
      prepMinutes: prep,
      available: draft.available,
    };
    setSaving(true);
    try {
      if (draft.id) {
        await api(`/menu/items/${draft.id}`, { method: "PATCH", body });
        setNotice({ kind: "success", text: `${body.name} updated.` });
      } else {
        await api("/menu/items", { method: "POST", body });
        setNotice({ kind: "success", text: `${body.name} added to the menu.` });
      }
      setSheetOpen(false);
      await load();
    } catch (err) {
      setFormError(messageFor(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <PageHeading
        eyebrow="Menu"
        title="The catalogue guests order from"
        description="Change prices, mark a dish sold out for service, and route each item to the right kitchen station."
        actions={
          mayManage ? (
            <Button icon="plus" onClick={openCreate}>
              Add item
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
      {!mayManage ? <Notice kind="info">Only owners and managers can edit the menu.</Notice> : null}

      <div className="kds-toolbar">
        <label className="search-box">
          <Icon name="search" size={18} />
          <input className="input" type="search" placeholder="Search dishes" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
        <div className="chip-row" role="group" aria-label="Category filter">
          <button type="button" className={cx("chip", !categoryId && "active")} onClick={() => setCategoryId("")}>
            All categories
          </button>
          {categories.map((cat) => (
            <button key={cat.id} type="button" className={cx("chip", categoryId === cat.id && "active")} onClick={() => setCategoryId(cat.id)}>
              {cat.name}
            </button>
          ))}
        </div>
        <span className="kds-delayed-count kds-muted">
          {visible.length} of {items.length} dishes
          {unavailableCount > 0 ? ` · ${unavailableCount} sold out` : ""}
        </span>
      </div>

      {loading ? (
        <div className="menu-admin-list">
          {[0, 1, 2, 3].map((n) => (
            <Skeleton key={n} className="menu-admin-skeleton" />
          ))}
        </div>
      ) : visible.length === 0 ? (
        <EmptyState
          icon="book"
          title={items.length === 0 ? "No dishes yet" : "No dishes match those filters"}
          body={items.length === 0 ? "Add the first dish so the floor and QR storefront can sell it." : "Try another category or clear the search."}
          action={
            items.length > 0 ? (
              <Button
                variant="outline"
                onClick={() => {
                  setQuery("");
                  setCategoryId("");
                }}
              >
                Clear filters
              </Button>
            ) : null
          }
        />
      ) : (
        <div className="menu-admin-list">
          {visible.map((item) => (
            <article key={item.id} className={cx("menu-admin-row", !item.effective_available && "sold-out")}>
              <span className={cx("kind-dot", item.kind)} role="img" aria-label={KIND_LABEL[item.kind] ?? item.kind} />
              <div className="menu-admin-main">
                <h3>{item.name}</h3>
                <p>
                  {item.category_name ?? "Uncategorised"}
                  {item.station_name ? ` · ${item.station_name}` : ""}
                  {item.tax_rate_bps !== null
                    ? ` · GST ${new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format(item.tax_rate_bps / 100)}%`
                    : ""}
                </p>
              </div>
              <span className="menu-admin-price tnum">{formatPaise(item.effective_price_paise)}</span>
              {item.effective_available ? null : <StatusPill tone="red">Sold out</StatusPill>}
              <button
                type="button"
                role="switch"
                aria-checked={Boolean(item.effective_available)}
                aria-label={`${item.effective_available ? "Mark" : "Make"} ${item.name} ${item.effective_available ? "sold out" : "available"}`}
                className={cx("toggle", Boolean(item.effective_available) && "on")}
                disabled={!mayManage || togglingId === item.id}
                onClick={() => void toggleAvailable(item)}
              >
                <span />
              </button>
              <Button size="sm" variant="ghost" disabled={!mayManage} onClick={() => openEdit(item)}>
                Edit
              </Button>
            </article>
          ))}
        </div>
      )}

      <Sheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        eyebrow={draft.id ? "Edit dish" : "New dish"}
        title={draft.id ? draft.name || "Edit dish" : "Add a dish"}
        footer={
          <Button type="submit" form="menu-item-form" loading={saving}>
            {draft.id ? "Save changes" : "Add to menu"}
          </Button>
        }
      >
        <form id="menu-item-form" className="form-stack" onSubmit={save} noValidate>
          {formError ? <Notice kind="error">{formError}</Notice> : null}
          <label className="field">
            <span className="field-label">Name</span>
            <input className="input" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="e.g. Paneer Tikka" />
          </label>
          <label className="field">
            <span className="field-label">Description</span>
            <textarea
              className="input"
              rows={2}
              value={draft.description}
              onChange={(e) => setDraft({ ...draft, description: e.target.value })}
              placeholder="Shown on the QR storefront"
            />
          </label>
          <div className="form-grid-2">
            <label className="field">
              <span className="field-label">Price (₹)</span>
              <input
                className="input tnum"
                inputMode="decimal"
                value={draft.priceRupees}
                onChange={(e) => setDraft({ ...draft, priceRupees: e.target.value })}
                placeholder="240"
              />
            </label>
            <label className="field">
              <span className="field-label">Kind</span>
              <select className="input" value={draft.kind} onChange={(e) => setDraft({ ...draft, kind: e.target.value as Draft["kind"] })}>
                <option value="veg">Veg</option>
                <option value="nonveg">Non-veg</option>
                <option value="egg">Egg</option>
                <option value="other">Other</option>
              </select>
            </label>
          </div>
          <div className="form-grid-2">
            <label className="field">
              <span className="field-label">Category</span>
              <select className="input" value={draft.categoryId} onChange={(e) => setDraft({ ...draft, categoryId: e.target.value })}>
                <option value="">Uncategorised</option>
                {categories.map((cat) => (
                  <option key={cat.id} value={cat.id}>
                    {cat.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span className="field-label">Kitchen station</span>
              <select className="input" value={draft.stationId} onChange={(e) => setDraft({ ...draft, stationId: e.target.value })}>
                <option value="">No station</option>
                {stations.map((station) => (
                  <option key={station.id} value={station.id}>
                    {station.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="form-grid-2">
            <label className="field">
              <span className="field-label">Prep minutes</span>
              <input
                className="input tnum"
                inputMode="numeric"
                value={draft.prepMinutes}
                onChange={(e) => setDraft({ ...draft, prepMinutes: e.target.value })}
              />
            </label>
            <label className="field">
              <span className="field-label">Available now</span>
              <span className="switch-line">
                <button
                  type="button"
                  role="switch"
                  aria-checked={draft.available}
                  aria-label="Available now"
                  className={cx("toggle", draft.available && "on")}
                  onClick={() => setDraft({ ...draft, available: !draft.available })}
                >
                  <span />
                </button>
                <small>{draft.available ? "Guests can order it" : "Hidden as sold out"}</small>
              </span>
            </label>
          </div>
          <div className="inline-add">
            <input
              className="input"
              value={newCategory}
              onChange={(e) => setNewCategory(e.target.value)}
              placeholder="New category name"
              aria-label="New category name"
            />
            <Button type="button" variant="outline" size="sm" loading={addingCategory} onClick={() => void addCategory()}>
              Add category
            </Button>
          </div>
        </form>
      </Sheet>
    </>
  );
}
