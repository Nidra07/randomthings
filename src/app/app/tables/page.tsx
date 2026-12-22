"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Icon } from "@/components/icons";
import { Button, EmptyState, Notice, PageHeading, Sheet, Skeleton, StatusPill, formatPaise } from "@/components/ui";
import { api, messageFor } from "@/lib/client";

type SessionOrder = { id: string; order_number: string; status: string; total_paise: number };
type SessionBill = { id: string; bill_number: string; status: string; total_paise: number };
type SessionInfo = {
  id: string;
  table_id: string;
  status: string;
  orders: SessionOrder[];
  bills: SessionBill[];
  total_paise: number;
};
type FloorTable = {
  id: string;
  name: string;
  capacity: number;
  status: string;
  area_id: string | null;
  session: SessionInfo | null;
};
type FloorArea = { id: string; name: string };
type Assistance = { id: string; table_name: string | null; reason?: string | null; created_at?: string };
type FloorResponse = { areas: FloorArea[]; tables: FloorTable[]; assistance: Assistance[] };
type MenuItem = {
  id: string;
  name: string;
  description: string | null;
  category_id: string | null;
  category_name: string | null;
  effective_price_paise: number;
  effective_available: number;
  kind?: string;
};
type MenuResponse = { categories: { id: string; name: string }[]; items: MenuItem[] };

type Cart = Record<string, number>;

function newKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return `order-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export default function TablesPage() {
  const [floor, setFloor] = useState<FloorResponse | null>(null);
  const [menu, setMenu] = useState<MenuResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: "success" | "error" | "info"; text: string } | null>(null);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [cart, setCart] = useState<Cart>({});
  const [search, setSearch] = useState("");
  const [firing, setFiring] = useState(false);
  const [fireError, setFireError] = useState<string | null>(null);
  const [idemKey, setIdemKey] = useState<string>("");

  const loadFloor = useCallback(async (initial: boolean) => {
    if (!initial) setRefreshing(true);
    try {
      const res = await api<FloorResponse>("/tables");
      setFloor(res);
      setError(null);
    } catch (err) {
      setError(messageFor(err));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  const loadMenu = useCallback(async () => {
    try {
      const res = await api<MenuResponse>("/menu");
      setMenu(res);
    } catch (err) {
      setError(messageFor(err));
    }
  }, []);

  useEffect(() => {
    void loadFloor(true);
    void loadMenu();
  }, [loadFloor, loadMenu]);

  const selected = useMemo(() => floor?.tables.find((t) => t.id === selectedId) ?? null, [floor, selectedId]);
  const selectedArea = useMemo(() => floor?.areas.find((a) => a.id === selected?.area_id)?.name ?? "Floor", [floor, selected]);

  const orderedCategories = useMemo(() => {
    if (!menu) return [];
    const query = search.trim().toLowerCase();
    const items = menu.items.filter((item) => item.effective_available && (!query || item.name.toLowerCase().includes(query) || (item.category_name ?? "").toLowerCase().includes(query)));
    const groups: { name: string; items: MenuItem[] }[] = [];
    const known = new Set<string>();
    for (const category of menu.categories) {
      const list = items.filter((item) => item.category_id === category.id);
      if (list.length > 0) {
        groups.push({ name: category.name, items: list });
        known.add(category.id);
      }
    }
    const rest = items.filter((item) => !item.category_id || !known.has(item.category_id));
    if (rest.length > 0) groups.push({ name: "Other", items: rest });
    return groups;
  }, [menu, search]);

  const cartLines = useMemo(() => {
    if (!menu) return [];
    return Object.entries(cart)
      .filter(([, qty]) => qty > 0)
      .map(([itemId, qty]) => {
        const item = menu.items.find((i) => i.id === itemId);
        return item ? { item, qty, total: item.effective_price_paise * qty } : null;
      })
      .filter((line): line is { item: MenuItem; qty: number; total: number } => line !== null);
  }, [cart, menu]);

  const cartCount = cartLines.reduce((sum, line) => sum + line.qty, 0);
  const cartSubtotal = cartLines.reduce((sum, line) => sum + line.total, 0);

  function openTable(table: FloorTable) {
    setSelectedId(table.id);
    setCart({});
    setSearch("");
    setFireError(null);
    setNotice(null);
    setIdemKey(newKey());
  }

  function closeSheet() {
    if (firing) return;
    setSelectedId(null);
    setCart({});
    setFireError(null);
  }

  function setQty(itemId: string, qty: number) {
    setCart((current) => {
      const next = { ...current };
      if (qty <= 0) delete next[itemId];
      else next[itemId] = Math.min(qty, 99);
      return next;
    });
  }

  async function fireOrder() {
    if (!selected || cartLines.length === 0 || firing) return;
    setFiring(true);
    setFireError(null);
    try {
      const lines = cartLines.map((line) => ({ itemId: line.item.id, qty: line.qty }));
      const result = await api<{ order_number?: string; id: string }>("/orders", {
        method: "POST",
        body: {
          channel: "dine_in",
          source: "pos",
          tableId: selected.id,
          tableSessionId: selected.session?.id ?? undefined,
          lines,
          idempotencyKey: idemKey,
        },
      });
      setSelectedId(null);
      setCart({});
      setNotice({
        kind: "success",
        text: `Order${result.order_number ? ` #${result.order_number}` : ""} fired to the kitchen for ${selected.name}.`,
      });
      await loadFloor(false);
    } catch (err) {
      setFireError(messageFor(err));
    } finally {
      setFiring(false);
    }
  }

  if (loading) {
    return (
      <div>
        <PageHeading eyebrow="Floor" title="Opening the floor map…" />
        <div className="table-grid">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <Skeleton key={i} style={{ height: 132, borderRadius: 18 }} />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div>
      <PageHeading
        eyebrow="Floor"
        title="Table map & order firing"
        description="Tap a table to open it, pick dishes and send the round to the kitchen. Occupied tables keep one session across rounds."
        actions={
          <>
            <Button variant="outline" icon="refresh" loading={refreshing} onClick={() => void loadFloor(false)}>
              Refresh
            </Button>
          </>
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
      {floor && floor.assistance.length > 0 ? (
        <div style={{ marginBottom: 16 }}>
          <Notice kind="warning">
            Assistance requested at {floor.assistance.map((a) => a.table_name ?? "a table").join(", ")}.
          </Notice>
        </div>
      ) : null}

      {floor && floor.tables.length === 0 ? (
        <EmptyState
          icon="table"
          title="No tables on this outlet yet"
          body="Add areas and tables from the admin settings, then come back to fire orders from the floor map."
        />
      ) : null}

      {floor && floor.tables.length > 0 ? (
        <div className="table-map">
          <div className="table-legend" aria-label="Table status legend">
            <span>
              <span className="legend-dot" /> Free
            </span>
            <span>
              <span className="legend-dot green" /> Occupied
            </span>
            <span>
              <span className="legend-dot amber" /> Reserved
            </span>
          </div>

          {floor.areas.map((area) => {
            const tables = floor.tables.filter((t) => t.area_id === area.id);
            if (tables.length === 0) return null;
            const free = tables.filter((t) => !t.session && t.status !== "reserved").length;
            return (
              <section key={area.id}>
                <div className="area-head">
                  <h2>{area.name}</h2>
                  <span>
                    {tables.length} tables · {free} free
                  </span>
                </div>
                <div className="table-grid">
                  {tables.map((table) => {
                    const occupied = Boolean(table.session);
                    const reserved = !occupied && table.status === "reserved";
                    return (
                      <button
                        key={table.id}
                        type="button"
                        className={`table-card${occupied ? " occupied" : reserved ? " reserved" : ""}`}
                        onClick={() => openTable(table)}
                      >
                        <div className="table-card-top">
                          <div>
                            <span className="table-name">{table.name}</span>
                            <span className="table-seats">{table.capacity} seats</span>
                          </div>
                          <span className="table-dot" aria-hidden="true" />
                        </div>
                        <div className="table-card-foot">
                          <span className="table-total tnum">{occupied && table.session ? formatPaise(table.session.total_paise) : reserved ? "Reserved" : "Open"}</span>
                          <span className="table-hint">
                            {occupied && table.session
                              ? `${table.session.orders.length} ${table.session.orders.length === 1 ? "order" : "orders"} · add round`
                              : "Tap to fire an order"}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </section>
            );
          })}

          {floor.tables.some((t) => !t.area_id || !floor.areas.some((a) => a.id === t.area_id)) ? (
            <section>
              <div className="area-head">
                <h2>Other tables</h2>
                <span>No area assigned</span>
              </div>
              <div className="table-grid">
                {floor.tables
                  .filter((t) => !t.area_id || !floor.areas.some((a) => a.id === t.area_id))
                  .map((table) => {
                    const occupied = Boolean(table.session);
                    return (
                      <button key={table.id} type="button" className={`table-card${occupied ? " occupied" : ""}`} onClick={() => openTable(table)}>
                        <div className="table-card-top">
                          <div>
                            <span className="table-name">{table.name}</span>
                            <span className="table-seats">{table.capacity} seats</span>
                          </div>
                          <span className="table-dot" aria-hidden="true" />
                        </div>
                        <div className="table-card-foot">
                          <span className="table-total tnum">{occupied && table.session ? formatPaise(table.session.total_paise) : "Open"}</span>
                          <span className="table-hint">{occupied ? "add round" : "Tap to fire an order"}</span>
                        </div>
                      </button>
                    );
                  })}
              </div>
            </section>
          ) : null}
        </div>
      ) : null}

      <Sheet
        open={Boolean(selected)}
        onClose={closeSheet}
        title={selected ? `${selected.name} · ${selectedArea}` : "Table"}
        eyebrow={selected?.session ? `Occupied · ${selected.session.orders.length} ${selected.session.orders.length === 1 ? "order" : "orders"} · ${formatPaise(selected.session.total_paise)}` : "Open table"}
        width={520}
        footer={
          <Button
            icon="fire"
            size="lg"
            className="btn-block"
            loading={firing}
            disabled={cartCount === 0}
            onClick={() => void fireOrder()}
          >
            {cartCount === 0 ? "Add dishes to fire a round" : `Fire ${cartCount} ${cartCount === 1 ? "item" : "items"} · ${formatPaise(cartSubtotal)}`}
          </Button>
        }
      >
        <div style={{ display: "grid", gap: 14 }}>
          {fireError ? <Notice kind="error">{fireError}</Notice> : null}

          {selected?.session ? (
            <div className="detail-row">
              <span>Running session</span>
              <strong>Adds to the table bill</strong>
            </div>
          ) : (
            <p className="field-hint">Firing this round opens a table session. Further rounds can be added until the bill is settled.</p>
          )}

          <div className="search-box">
            <Icon name="search" size={18} />
            <input
              className="input"
              placeholder="Search dishes or categories"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              aria-label="Search menu"
            />
          </div>

          {orderedCategories.length === 0 ? (
            <EmptyState icon="book" title="No dishes found" body={search ? "Try another dish name or category." : "Add dishes to the menu to start firing orders."} />
          ) : (
            orderedCategories.map((group) => (
              <div key={group.name}>
                <p className="detail-title">{group.name}</p>
                <div className="menu-list" style={{ marginTop: 8 }}>
                  {group.items.map((item) => {
                    const qty = cart[item.id] ?? 0;
                    return (
                      <div key={item.id} className={`menu-item-row${qty > 0 ? " added" : ""}`}>
                        <div className="menu-item-main">
                          <strong>
                            {item.name}
                            {item.kind === "non_veg" ? <span className="legend-dot amber" style={{ marginLeft: 8 }} aria-label="Non-vegetarian" /> : null}
                          </strong>
                          <small>
                            {item.description ? `${item.description} · ` : ""}
                            {formatPaise(item.effective_price_paise)}
                          </small>
                        </div>
                        {qty > 0 ? (
                          <div className="qty-control">
                            <button type="button" onClick={() => setQty(item.id, qty - 1)} aria-label={`Remove one ${item.name}`}>
                              <Icon name="minus" size={16} />
                            </button>
                            <span>{qty}</span>
                            <button type="button" onClick={() => setQty(item.id, qty + 1)} aria-label={`Add one ${item.name}`}>
                              <Icon name="plus" size={16} />
                            </button>
                          </div>
                        ) : (
                          <button type="button" className="add-btn" onClick={() => setQty(item.id, 1)} aria-label={`Add ${item.name}`}>
                            Add
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))
          )}

          <div className="cart-box">
            {cartLines.length === 0 ? (
              <p className="field-hint">Nothing in this round yet. Pick dishes above, then fire to the kitchen.</p>
            ) : (
              <>
                <div className="cart-lines">
                  {cartLines.map((line) => (
                    <div key={line.item.id} className="cart-line">
                      <div>
                        <strong>
                          {line.item.name} × {line.qty}
                        </strong>
                        <small>{formatPaise(line.item.effective_price_paise)} each</small>
                      </div>
                      <span className="tnum">{formatPaise(line.total)}</span>
                    </div>
                  ))}
                </div>
                <div className="cart-totals">
                  <div>
                    <span>Subtotal</span>
                    <span className="tnum">{formatPaise(cartSubtotal)}</span>
                  </div>
                  <div>
                    <span>Tax</span>
                    <span>Added at billing</span>
                  </div>
                  <div className="cart-grand">
                    <span>Round total</span>
                    <span className="tnum">{formatPaise(cartSubtotal)}</span>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      </Sheet>
    </div>
  );
}
