"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Button, EmptyState, Notice, PageHeading, Skeleton, StatusPill } from "@/components/ui";
import { pretty } from "@/components/platform/helpers";
import { api, messageFor } from "@/lib/client";

type Outlet = {
  id: string;
  name: string;
  address: string;
  city: string;
  state_code: string;
  pincode: string;
  gstin: string | null;
  phone: string;
  timezone: string;
  is_default: number;
};

type SettingsResponse = {
  settings: Record<string, string>;
  restaurant: {
    name: string;
    gstin: string | null;
    fssai: string | null;
    address: string;
    city: string;
    state_code: string;
    pincode: string;
    phone: string;
  };
  outlet: Outlet;
  outlets: Outlet[];
};

type Station = {
  id: string;
  name: string;
  kind: string;
  active: number;
  categories: { id: string; name: string }[];
};

type Printer = {
  id: string;
  name: string;
  type: string;
  paper_width_mm: number;
  station_id: string;
  station_name: string | null;
  address: string;
  active: number;
};

const STATION_KINDS = ["kitchen", "bar", "grill", "dessert", "beverage", "other"];
const PRINTER_TYPES = ["usb", "bt", "network"];

export default function SettingsPage() {
  const [data, setData] = useState<SettingsResponse | null>(null);
  const [stations, setStations] = useState<Station[] | null>(null);
  const [printers, setPrinters] = useState<Printer[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: "success" | "error"; text: string } | null>(null);

  const [oName, setOName] = useState("");
  const [oAddress, setOAddress] = useState("");
  const [oCity, setOCity] = useState("");
  const [oState, setOState] = useState("");
  const [oPincode, setOPincode] = useState("");
  const [oGstin, setOGstin] = useState("");
  const [oPhone, setOPhone] = useState("");

  const [rGstin, setRGstin] = useState("");
  const [rFssai, setRFssai] = useState("");
  const [rName, setRName] = useState("");

  const [taxScheme, setTaxScheme] = useState("regular");
  const [taxRate, setTaxRate] = useState("5");
  const [pricesInclude, setPricesInclude] = useState(true);
  const [maxDiscount, setMaxDiscount] = useState("50");
  const [savingProfile, setSavingProfile] = useState(false);
  const [savingTax, setSavingTax] = useState(false);

  const [stName, setStName] = useState("");
  const [stKind, setStKind] = useState("kitchen");
  const [savingStation, setSavingStation] = useState(false);
  const [stationError, setStationError] = useState<string | null>(null);

  const [prName, setPrName] = useState("");
  const [prType, setPrType] = useState("network");
  const [prWidth, setPrWidth] = useState("80");
  const [prStation, setPrStation] = useState("");
  const [prAddress, setPrAddress] = useState("");
  const [savingPrinter, setSavingPrinter] = useState(false);
  const [printerError, setPrinterError] = useState<string | null>(null);
  const [togglingPrinter, setTogglingPrinter] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [s, st, pr] = await Promise.all([
        api<SettingsResponse>("/settings"),
        api<Station[]>("/stations"),
        api<Printer[]>("/printers"),
      ]);
      setData(s);
      setStations(st);
      setPrinters(pr);
      const o = s.outlet;
      setOName(o.name);
      setOAddress(o.address ?? "");
      setOCity(o.city ?? "");
      setOState(o.state_code ?? "");
      setOPincode(o.pincode ?? "");
      setOGstin(o.gstin ?? "");
      setOPhone(o.phone ?? "");
      setRName(s.restaurant.name ?? "");
      setRGstin(s.restaurant.gstin ?? "");
      setRFssai(s.restaurant.fssai ?? "");
      setTaxScheme(s.settings["tax.scheme"] ?? "regular");
      setTaxRate(String(Number(s.settings["tax.default_rate_bps"] ?? "500") / 100));
      setPricesInclude((s.settings["tax.prices_include_tax"] ?? "true") !== "false");
      setMaxDiscount(s.settings["orders.max_discount_percent"] ?? "50");
      setPrStation((current) => current || st[0]?.id || "");
      setError(null);
    } catch (err) {
      setError(messageFor(err));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function saveProfile(event: FormEvent) {
    event.preventDefault();
    if (oName.trim().length < 2) {
      setNotice({ kind: "error", text: "Outlet name needs at least 2 characters." });
      return;
    }
    setSavingProfile(true);
    setNotice(null);
    try {
      await api("/settings", {
        method: "PATCH",
        body: {
          restaurant: { name: rName.trim(), gstin: rGstin.trim() || null, fssai: rFssai.trim() || null },
          outlet: {
            name: oName.trim(),
            address: oAddress.trim(),
            city: oCity.trim(),
            stateCode: oState.trim(),
            pincode: oPincode.trim(),
            gstin: oGstin.trim() || null,
            phone: oPhone.trim(),
          },
        },
      });
      setNotice({ kind: "success", text: "Outlet and business profile saved." });
      await load();
    } catch (err) {
      setNotice({ kind: "error", text: messageFor(err) });
    } finally {
      setSavingProfile(false);
    }
  }

  async function saveTax(event: FormEvent) {
    event.preventDefault();
    const rate = Number(taxRate);
    if (!Number.isFinite(rate) || rate < 0 || rate > 28) {
      setNotice({ kind: "error", text: "Default tax rate must be between 0% and 28%." });
      return;
    }
    const discount = Number(maxDiscount);
    if (!Number.isFinite(discount) || discount < 0 || discount > 100) {
      setNotice({ kind: "error", text: "Max discount must be between 0% and 100%." });
      return;
    }
    setSavingTax(true);
    setNotice(null);
    try {
      await api("/settings", {
        method: "PATCH",
        body: {
          settings: {
            "tax.scheme": taxScheme,
            "tax.default_rate_bps": Math.round(rate * 100),
            "tax.prices_include_tax": pricesInclude,
            "orders.max_discount_percent": Math.round(discount),
          },
        },
      });
      setNotice({ kind: "success", text: "Tax profile saved. New bills use these rates." });
      await load();
    } catch (err) {
      setNotice({ kind: "error", text: messageFor(err) });
    } finally {
      setSavingTax(false);
    }
  }

  async function addStation(event: FormEvent) {
    event.preventDefault();
    if (stName.trim().length < 1) {
      setStationError("Station name is required.");
      return;
    }
    setSavingStation(true);
    setStationError(null);
    try {
      await api("/stations", { method: "POST", body: { name: stName.trim(), kind: stKind } });
      setStName("");
      setNotice({ kind: "success", text: "Kitchen station added." });
      await load();
    } catch (err) {
      setStationError(messageFor(err));
    } finally {
      setSavingStation(false);
    }
  }

  async function addPrinter(event: FormEvent) {
    event.preventDefault();
    if (prName.trim().length < 1) {
      setPrinterError("Printer name is required.");
      return;
    }
    if (!prStation) {
      setPrinterError("Create a station first, then attach the printer to it.");
      return;
    }
    const width = Number(prWidth);
    setSavingPrinter(true);
    setPrinterError(null);
    try {
      await api("/printers", {
        method: "POST",
        body: {
          name: prName.trim(),
          type: prType,
          paperWidthMm: width === 58 ? 58 : 80,
          stationId: prStation,
          address: prAddress.trim() || undefined,
        },
      });
      setPrName("");
      setPrAddress("");
      setNotice({ kind: "success", text: "Printer attached to station." });
      await load();
    } catch (err) {
      setPrinterError(messageFor(err));
    } finally {
      setSavingPrinter(false);
    }
  }

  async function togglePrinter(printer: Printer) {
    setTogglingPrinter(printer.id);
    setNotice(null);
    try {
      await api(`/printers/${printer.id}`, { method: "PATCH", body: { active: !printer.active, address: printer.address || undefined } });
      setNotice({ kind: "success", text: `${printer.name} ${printer.active ? "paused" : "enabled"}.` });
      await load();
    } catch (err) {
      setNotice({ kind: "error", text: messageFor(err) });
    } finally {
      setTogglingPrinter(null);
    }
  }

  if (error && !data) {
    return (
      <div>
        <PageHeading eyebrow="Workspace" title="Settings" />
        <Notice kind="error">{error}</Notice>
      </div>
    );
  }

  return (
    <div>
      <PageHeading
        eyebrow="Workspace"
        title="Outlet settings"
        description="Outlet profile, tax identity, kitchen stations and printers for the active outlet."
      />

      {notice ? (
        <div style={{ marginBottom: 16 }}>
          <Notice kind={notice.kind}>{notice.text}</Notice>
        </div>
      ) : null}

      {!data ? (
        <div className="dash-grid">
          <Skeleton style={{ height: 340, borderRadius: 18 }} />
          <Skeleton style={{ height: 340, borderRadius: 18 }} />
        </div>
      ) : (
        <div className="dash-grid">
          <div className="stack">
            <section className="section-card">
              <div className="section-card-head">
                <div>
                  <h2>Business and outlet profile</h2>
                  <p>Appears on bills, receipts and GST invoices</p>
                </div>
              </div>
              <div className="section-card-body">
                <form className="form-stack" onSubmit={saveProfile}>
                  <label className="field">
                    <span className="field-label">Business name</span>
                    <input className="input" value={rName} onChange={(e) => setRName(e.target.value)} maxLength={120} required />
                  </label>
                  <div className="form-grid-2">
                    <label className="field">
                      <span className="field-label">Restaurant GSTIN</span>
                      <input className="input" value={rGstin} onChange={(e) => setRGstin(e.target.value)} maxLength={20} placeholder="e.g. 27ABCDE1234F1Z5" />
                    </label>
                    <label className="field">
                      <span className="field-label">FSSAI licence</span>
                      <input className="input" value={rFssai} onChange={(e) => setRFssai(e.target.value)} maxLength={20} />
                    </label>
                  </div>
                  <div className="form-grid-2">
                    <label className="field">
                      <span className="field-label">Outlet name</span>
                      <input className="input" value={oName} onChange={(e) => setOName(e.target.value)} maxLength={120} required />
                    </label>
                    <label className="field">
                      <span className="field-label">Outlet phone</span>
                      <input className="input" value={oPhone} onChange={(e) => setOPhone(e.target.value)} maxLength={15} />
                    </label>
                  </div>
                  <label className="field">
                    <span className="field-label">Address</span>
                    <textarea className="textarea" rows={2} maxLength={300} value={oAddress} onChange={(e) => setOAddress(e.target.value)} />
                  </label>
                  <div className="form-grid-2">
                    <label className="field">
                      <span className="field-label">City</span>
                      <input className="input" value={oCity} onChange={(e) => setOCity(e.target.value)} maxLength={80} />
                    </label>
                    <label className="field">
                      <span className="field-label">State code</span>
                      <input className="input" value={oState} onChange={(e) => setOState(e.target.value.replace(/\D/g, ""))} maxLength={4} placeholder="e.g. 27" />
                    </label>
                  </div>
                  <div className="form-grid-2">
                    <label className="field">
                      <span className="field-label">Pincode</span>
                      <input className="input" value={oPincode} onChange={(e) => setOPincode(e.target.value)} maxLength={10} inputMode="numeric" />
                    </label>
                    <label className="field">
                      <span className="field-label">Outlet GSTIN</span>
                      <input className="input" value={oGstin} onChange={(e) => setOGstin(e.target.value)} maxLength={20} />
                    </label>
                  </div>
                  <div>
                    <Button type="submit" loading={savingProfile}>
                      Save profile
                    </Button>
                  </div>
                </form>

                <div style={{ borderTop: "1px solid var(--border)", margin: "18px 0" }} />

                <p className="field-hint" style={{ margin: "0 0 8px" }}>
                  Outlets on this restaurant
                </p>
                <div className="activity-list">
                  {data.outlets.map((o) => (
                    <div key={o.id} className="activity-row">
                      <div className="activity-main">
                        <strong>{o.name}</strong>
                        <small>{[o.city, o.state_code, o.pincode].filter(Boolean).join(" · ") || "No address on file"}</small>
                      </div>
                      {o.is_default ? <StatusPill tone="green">Default</StatusPill> : null}
                    </div>
                  ))}
                </div>
              </div>
            </section>

            <section className="section-card">
              <div className="section-card-head">
                <div>
                  <h2>Kitchen stations</h2>
                  <p>{stations ? `${stations.length} stations` : "Loading…"}</p>
                </div>
              </div>
              <div className="section-card-body">
                {stations === null ? (
                  <Skeleton style={{ height: 120, borderRadius: 12 }} />
                ) : stations.length === 0 ? (
                  <EmptyState icon="chef" title="No stations yet" body="Add a kitchen, bar or dessert station so tickets route to the right screen." />
                ) : (
                  <div className="activity-list">
                    {stations.map((s) => (
                      <div key={s.id} className="activity-row">
                        <div className="activity-main">
                          <strong>{s.name}</strong>
                          <small>
                            {pretty(s.kind)} · {s.categories.length ? `${s.categories.length} categories` : "All dishes"}
                          </small>
                        </div>
                        <StatusPill tone={s.active ? "green" : "neutral"}>{s.active ? "Active" : "Off"}</StatusPill>
                      </div>
                    ))}
                  </div>
                )}

                <form className="form-stack" style={{ marginTop: 16 }} onSubmit={addStation}>
                  {stationError ? <Notice kind="error">{stationError}</Notice> : null}
                  <div className="form-grid-2">
                    <label className="field">
                      <span className="field-label">New station name</span>
                      <input className="input" value={stName} onChange={(e) => setStName(e.target.value)} maxLength={80} placeholder="e.g. Tandoor" required />
                    </label>
                    <label className="field">
                      <span className="field-label">Kind</span>
                      <select className="select" value={stKind} onChange={(e) => setStKind(e.target.value)}>
                        {STATION_KINDS.map((k) => (
                          <option key={k} value={k}>
                            {pretty(k)}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <div>
                    <Button type="submit" variant="outline" icon="plus" loading={savingStation}>
                      Add station
                    </Button>
                  </div>
                </form>
              </div>
            </section>
          </div>

          <div className="stack">
            <section className="section-card">
              <div className="section-card-head">
                <div>
                  <h2>Tax profile</h2>
                  <p>Default GST rate and billing behaviour</p>
                </div>
              </div>
              <div className="section-card-body">
                <form className="form-stack" onSubmit={saveTax}>
                  <label className="field">
                    <span className="field-label">Tax scheme</span>
                    <select className="select" value={taxScheme} onChange={(e) => setTaxScheme(e.target.value)}>
                      <option value="regular">Regular GST</option>
                      <option value="composition">Composition scheme</option>
                      <option value="none">No tax (exempt)</option>
                    </select>
                  </label>
                  <label className="field">
                    <span className="field-label">Default GST rate (%)</span>
                    <input className="input" type="number" min={0} max={28} step="0.01" value={taxRate} onChange={(e) => setTaxRate(e.target.value)} required />
                    <span className="field-hint">Restaurant service rate is usually 5%. Stored as basis points.</span>
                  </label>
                  <label className="field">
                    <span className="field-label">Menu prices</span>
                    <select className="select" value={pricesInclude ? "1" : "0"} onChange={(e) => setPricesInclude(e.target.value === "1")}>
                      <option value="1">Include tax in menu prices</option>
                      <option value="0">Add tax on top at billing</option>
                    </select>
                  </label>
                  <label className="field">
                    <span className="field-label">Max staff discount (%)</span>
                    <input className="input" type="number" min={0} max={100} step={1} value={maxDiscount} onChange={(e) => setMaxDiscount(e.target.value)} required />
                    <span className="field-hint">Anything above this still needs a manager PIN.</span>
                  </label>
                  <div>
                    <Button type="submit" loading={savingTax}>
                      Save tax profile
                    </Button>
                  </div>
                </form>
              </div>
            </section>

            <section className="section-card">
              <div className="section-card-head">
                <div>
                  <h2>Printers</h2>
                  <p>{printers ? `${printers.length} configured` : "Loading…"}</p>
                </div>
              </div>
              <div className="section-card-body">
                {printers === null ? (
                  <Skeleton style={{ height: 120, borderRadius: 12 }} />
                ) : printers.length === 0 ? (
                  <EmptyState icon="receipt" title="No printers yet" body="Attach a USB, Bluetooth or network printer to a station to print KOTs and receipts." />
                ) : (
                  <div className="activity-list">
                    {printers.map((p) => (
                      <div key={p.id} className="activity-row">
                        <div className="activity-main">
                          <strong>{p.name}</strong>
                          <small>
                            {pretty(p.type)} · {p.paper_width_mm}mm · {p.station_name ?? "No station"}
                            {p.address ? ` · ${p.address}` : ""}
                          </small>
                        </div>
                        <div className="activity-side" style={{ display: "flex", alignItems: "center", gap: 8 }}>
                          <StatusPill tone={p.active ? "green" : "neutral"}>{p.active ? "On" : "Paused"}</StatusPill>
                          <Button size="sm" variant="outline" loading={togglingPrinter === p.id} onClick={() => void togglePrinter(p)}>
                            {p.active ? "Pause" : "Enable"}
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <form className="form-stack" style={{ marginTop: 16 }} onSubmit={addPrinter}>
                  {printerError ? <Notice kind="error">{printerError}</Notice> : null}
                  <label className="field">
                    <span className="field-label">Printer name</span>
                    <input className="input" value={prName} onChange={(e) => setPrName(e.target.value)} maxLength={80} placeholder="e.g. Kitchen KOT" required />
                  </label>
                  <div className="form-grid-2">
                    <label className="field">
                      <span className="field-label">Connection</span>
                      <select className="select" value={prType} onChange={(e) => setPrType(e.target.value)}>
                        {PRINTER_TYPES.map((t) => (
                          <option key={t} value={t}>
                            {pretty(t)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="field">
                      <span className="field-label">Paper width</span>
                      <select className="select" value={prWidth} onChange={(e) => setPrWidth(e.target.value)}>
                        <option value="58">58 mm</option>
                        <option value="80">80 mm</option>
                      </select>
                    </label>
                  </div>
                  <label className="field">
                    <span className="field-label">Station</span>
                    <select className="select" value={prStation} onChange={(e) => setPrStation(e.target.value)}>
                      <option value="">Choose a station</option>
                      {(stations ?? []).map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="field">
                    <span className="field-label">Address (optional)</span>
                    <input className="input" value={prAddress} onChange={(e) => setPrAddress(e.target.value)} maxLength={200} placeholder="e.g. 192.168.1.50:9100 or MAC address" />
                  </label>
                  <div>
                    <Button type="submit" variant="outline" icon="plus" loading={savingPrinter}>
                      Add printer
                    </Button>
                  </div>
                </form>
              </div>
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
