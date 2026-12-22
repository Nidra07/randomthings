"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Button, EmptyState, Notice, PageHeading, Sheet, Skeleton, StatusPill, formatDate, formatPaise } from "@/components/ui";
import { pretty } from "@/components/platform/helpers";
import { api, messageFor } from "@/lib/client";

type Reservation = {
  id: string;
  customer_name: string;
  phone: string;
  party_size: number;
  reserved_at: string;
  status: string;
  slot_name: string | null;
  start_time: string | null;
  end_time: string | null;
  table_name: string | null;
  notes: string | null;
  deposit_paise: number;
};

type Slot = { id: string; name: string; start_time: string; end_time: string; active: number };

type Customer = {
  id: string;
  name: string;
  phone: string;
  email: string | null;
  tier: string;
  points: number;
  visits: number;
  total_spend_paise: number;
  marketing_consent: number;
  created_at: string;
};

type Feedback = { id: string; customer_name: string | null; phone: string | null; rating: number; comment: string | null; created_at: string };

const RES_STATUSES = ["pending", "confirmed", "seated", "completed", "cancelled", "no_show"];

function tone(status: string): "green" | "amber" | "red" | "neutral" {
  if (status === "confirmed" || status === "completed") return "green";
  if (status === "cancelled" || status === "no_show") return "red";
  if (status === "pending" || status === "seated") return "amber";
  return "neutral";
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

export default function GuestsPage() {
  const [tab, setTab] = useState<"reservations" | "customers" | "feedback">("reservations");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: "success" | "error"; text: string } | null>(null);

  const [date, setDate] = useState(today());
  const [statusFilter, setStatusFilter] = useState("");
  const [reservations, setReservations] = useState<Reservation[] | null>(null);
  const [slots, setSlots] = useState<Slot[]>([]);
  const [bookingOpen, setBookingOpen] = useState(false);
  const [bName, setBName] = useState("");
  const [bPhone, setBPhone] = useState("");
  const [bParty, setBParty] = useState("2");
  const [bSlot, setBSlot] = useState("");
  const [bDate, setBDate] = useState(today());
  const [bNotes, setBNotes] = useState("");
  const [bDeposit, setBDeposit] = useState("0");
  const [bError, setBError] = useState<string | null>(null);
  const [booking, setBooking] = useState(false);
  const [updatingRes, setUpdatingRes] = useState<string | null>(null);

  const [query, setQuery] = useState("");
  const [customers, setCustomers] = useState<Customer[] | null>(null);
  const [feedback, setFeedback] = useState<{ feedback: Feedback[]; average_rating: number; count: number } | null>(null);
  const [addCustOpen, setAddCustOpen] = useState(false);
  const [cName, setCName] = useState("");
  const [cPhone, setCPhone] = useState("");
  const [cEmail, setCEmail] = useState("");
  const [cConsent, setCConsent] = useState(false);
  const [cError, setCError] = useState<string | null>(null);
  const [savingCust, setSavingCust] = useState(false);

  const [pointsFor, setPointsFor] = useState<Customer | null>(null);
  const [delta, setDelta] = useState("");
  const [pointsNote, setPointsNote] = useState("");
  const [savingPoints, setSavingPoints] = useState(false);
  const [pointsError, setPointsError] = useState<string | null>(null);

  const loadReservations = useCallback(async () => {
    try {
      const qs = new URLSearchParams();
      if (date) qs.set("date", date);
      if (statusFilter) qs.set("status", statusFilter);
      setReservations(await api<Reservation[]>(`/reservations?${qs.toString()}`));
      setError(null);
    } catch (err) {
      setError(messageFor(err));
    }
  }, [date, statusFilter]);

  const loadCustomers = useCallback(async () => {
    try {
      const qs = new URLSearchParams();
      if (query.trim()) qs.set("q", query.trim());
      const res = await api<{ customers: Customer[] }>(`/customers?${qs.toString()}`);
      setCustomers(res.customers);
      setError(null);
    } catch (err) {
      setError(messageFor(err));
    }
  }, [query]);

  const loadFeedback = useCallback(async () => {
    try {
      setFeedback(await api<{ feedback: Feedback[]; average_rating: number; count: number }>("/feedback"));
      setError(null);
    } catch (err) {
      setError(messageFor(err));
    }
  }, []);

  useEffect(() => {
    void loadReservations();
  }, [loadReservations]);

  useEffect(() => {
    api<Slot[]>("/slots")
      .then((list) => {
        setSlots(list.filter((s) => s.active));
        if (list.length > 0) setBSlot((current) => current || list.find((s) => s.active)?.id || "");
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    void loadCustomers();
  }, [loadCustomers]);

  useEffect(() => {
    void loadFeedback();
  }, [loadFeedback]);

  const tierCounts = useMemo(() => {
    const counts = { new: 0, silver: 0, gold: 0 };
    for (const c of customers ?? []) {
      if (c.tier === "gold") counts.gold += 1;
      else if (c.tier === "silver") counts.silver += 1;
      else counts.new += 1;
    }
    return counts;
  }, [customers]);

  async function createBooking(event: FormEvent) {
    event.preventDefault();
    if (bName.trim().length < 1) return setBError("Enter the guest's name.");
    if (!/^\d{10}$/.test(bPhone.trim())) return setBError("Enter a 10-digit phone number.");
    const party = Number(bParty);
    if (!Number.isInteger(party) || party < 1) return setBError("Party size must be at least 1.");
    if (!bSlot) return setBError("Create a reservation slot in Settings or choose one below.");
    const dep = Number(bDeposit);
    if (!Number.isFinite(dep) || dep < 0) return setBError("Deposit must be 0 or more.");
    setBooking(true);
    setBError(null);
    try {
      await api("/reservations", {
        method: "POST",
        body: {
          customerName: bName.trim(),
          phone: bPhone.trim(),
          partySize: party,
          slotId: bSlot,
          date: bDate,
          notes: bNotes.trim() || undefined,
          depositPaise: Math.round(dep * 100),
        },
      });
      setBookingOpen(false);
      setBName("");
      setBPhone("");
      setBParty("2");
      setBNotes("");
      setBDeposit("0");
      setDate(bDate);
      setNotice({ kind: "success", text: `Booking created for ${bDate}.` });
      await loadReservations();
    } catch (err) {
      setBError(messageFor(err));
    } finally {
      setBooking(false);
    }
  }

  async function updateStatus(res: Reservation, status: string) {
    setUpdatingRes(res.id);
    setNotice(null);
    try {
      await api(`/reservations/${res.id}`, { method: "PATCH", body: { status } });
      setNotice({ kind: "success", text: `${res.customer_name}'s booking marked ${pretty(status).toLowerCase()}.` });
      await loadReservations();
    } catch (err) {
      setNotice({ kind: "error", text: messageFor(err) });
    } finally {
      setUpdatingRes(null);
    }
  }

  function openAddCustomer() {
    setCName("");
    setCPhone("");
    setCEmail("");
    setCConsent(false);
    setCError(null);
    setAddCustOpen(true);
  }

  async function addCustomer(event: FormEvent) {
    event.preventDefault();
    if (!/^\d{10}$/.test(cPhone.trim())) return setCError("Enter a 10-digit phone number.");
    setSavingCust(true);
    setCError(null);
    try {
      await api("/customers", {
        method: "POST",
        body: { name: cName.trim(), phone: cPhone.trim(), email: cEmail.trim() || null, marketingConsent: cConsent },
      });
      setAddCustOpen(false);
      setNotice({ kind: "success", text: "Customer added." });
      await loadCustomers();
    } catch (err) {
      setCError(messageFor(err));
    } finally {
      setSavingCust(false);
    }
  }

  function openPoints(customer: Customer) {
    setPointsFor(customer);
    setDelta("");
    setPointsNote("");
    setPointsError(null);
  }

  async function adjustPoints(event: FormEvent) {
    event.preventDefault();
    if (!pointsFor) return;
    const value = Number(delta);
    if (!Number.isInteger(value) || value === 0) return setPointsError("Enter a non-zero whole number of points (use a minus sign to deduct).");
    setSavingPoints(true);
    setPointsError(null);
    try {
      await api(`/customers/${pointsFor.id}/points`, {
        method: "POST",
        body: { deltaPoints: value, note: pointsNote.trim() || undefined },
      });
      setNotice({ kind: "success", text: `${pointsFor.name || pointsFor.phone}: ${value > 0 ? "+" : ""}${value} points.` });
      setPointsFor(null);
      await loadCustomers();
    } catch (err) {
      setPointsError(messageFor(err));
    } finally {
      setSavingPoints(false);
    }
  }

  return (
    <div>
      <PageHeading
        eyebrow="Front of house"
        title="Guests"
        description="Reservations, customers with loyalty points and guest feedback in one place."
        actions={
          <Button icon="plus" onClick={() => (tab === "reservations" ? setBookingOpen(true) : openAddCustomer())} disabled={tab === "feedback"}>
            {tab === "customers" ? "Add customer" : "New booking"}
          </Button>
        }
      />

      <div className="segmented" role="tablist" aria-label="Guest sections" style={{ marginBottom: 16, flexWrap: "wrap" }}>
        {(
          [
            ["reservations", "Reservations"],
            ["customers", "Customers & loyalty"],
            ["feedback", "Feedback"],
          ] as const
        ).map(([key, label]) => (
          <button key={key} type="button" role="tab" aria-selected={tab === key} className={tab === key ? "seg-btn active" : "seg-btn"} onClick={() => setTab(key)}>
            {label}
          </button>
        ))}
      </div>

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

      {tab === "reservations" ? (
        <section className="section-card">
          <div className="section-card-head">
            <div>
              <h2>Bookings</h2>
              <p>{reservations ? `${reservations.length} shown` : "Loading…"}</p>
            </div>
          </div>
          <div className="section-card-body">
            <div className="filter-bar" style={{ marginBottom: 14 }}>
              <label className="field" style={{ margin: 0, minWidth: 160 }}>
                <span className="field-label">Date</span>
                <input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
              </label>
              <label className="field" style={{ margin: 0, minWidth: 160 }}>
                <span className="field-label">Status</span>
                <select className="select" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                  <option value="">All statuses</option>
                  {RES_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {pretty(s)}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {reservations === null ? (
              <div className="stack">
                {[0, 1, 2].map((i) => (
                  <Skeleton key={i} style={{ height: 54, borderRadius: 12 }} />
                ))}
              </div>
            ) : reservations.length === 0 ? (
              <EmptyState
                icon="calendar"
                title="No bookings for this view"
                body="Try another date or status, or create a booking for this guest."
              />
            ) : (
              <div className="table-scroll">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Guest</th>
                      <th>Time</th>
                      <th>Party</th>
                      <th>Status</th>
                      <th>Deposit</th>
                      <th aria-label="Actions" />
                    </tr>
                  </thead>
                  <tbody>
                    {reservations.map((r) => (
                      <tr key={r.id}>
                        <td>
                          <strong className="cell-strong">{r.customer_name}</strong>
                          <small className="cell-sub">
                            {r.phone}
                            {r.table_name ? ` · ${r.table_name}` : ""}
                          </small>
                        </td>
                        <td>
                          {formatDate(r.reserved_at, true)}
                          <small className="cell-sub">{r.slot_name ?? "Custom time"}</small>
                        </td>
                        <td className="tnum">{r.party_size}</td>
                        <td>
                          <StatusPill tone={tone(r.status)}>{pretty(r.status)}</StatusPill>
                        </td>
                        <td className="tnum">{formatPaise(r.deposit_paise)}</td>
                        <td>
                          {r.status === "pending" || r.status === "confirmed" ? (
                            <div className="cluster" style={{ gap: 6 }}>
                              {r.status === "pending" ? (
                                <Button size="sm" variant="outline" loading={updatingRes === r.id} onClick={() => void updateStatus(r, "confirmed")}>
                                  Confirm
                                </Button>
                              ) : (
                                <Button size="sm" variant="outline" loading={updatingRes === r.id} onClick={() => void updateStatus(r, "seated")}>
                                  Seat
                                </Button>
                              )}
                              <Button size="sm" variant="ghost" loading={updatingRes === r.id} onClick={() => void updateStatus(r, "cancelled")}>
                                Cancel
                              </Button>
                            </div>
                          ) : r.status === "seated" ? (
                            <Button size="sm" variant="outline" loading={updatingRes === r.id} onClick={() => void updateStatus(r, "completed")}>
                              Complete
                            </Button>
                          ) : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>
      ) : null}

      {tab === "customers" ? (
        <>
          <div className="stat-grid">
            <div className="stat-card">
              <span className="stat-label">Customers</span>
              <strong className="stat-value tnum">{customers ? customers.length : "—"}</strong>
              <span className="stat-sub">Matching current search</span>
            </div>
            <div className="stat-card stat-card-accent">
              <span className="stat-label">Gold tier</span>
              <strong className="stat-value tnum">{customers ? tierCounts.gold : "—"}</strong>
              <span className="stat-sub">{customers ? `${tierCounts.silver} silver · ${tierCounts.new} new` : "Loading"}</span>
            </div>
          </div>
          <section className="section-card">
            <div className="section-card-head">
              <div>
                <h2>Customers and loyalty</h2>
                <p>Spend, tier and points per customer</p>
              </div>
            </div>
            <div className="section-card-body">
              <div className="filter-bar" style={{ marginBottom: 14 }}>
                <label className="search-box">
                  <span className="sr-only">Search customers</span>
                  <input className="input" type="search" placeholder="Search by name, phone or email" value={query} onChange={(e) => setQuery(e.target.value)} />
                </label>
              </div>
              {customers === null ? (
                <div className="stack">
                  {[0, 1, 2].map((i) => (
                    <Skeleton key={i} style={{ height: 54, borderRadius: 12 }} />
                  ))}
                </div>
              ) : customers.length === 0 ? (
                <EmptyState
                  icon="users"
                  title={query ? "No customers match that search" : "No customers yet"}
                  body={query ? "Clear the search to see everyone." : "Customers are added at billing or manually here."}
                />
              ) : (
                <div className="table-scroll">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Customer</th>
                        <th>Tier</th>
                        <th>Visits</th>
                        <th>Spend</th>
                        <th>Points</th>
                        <th aria-label="Actions" />
                      </tr>
                    </thead>
                    <tbody>
                      {customers.map((c) => (
                        <tr key={c.id}>
                          <td>
                            <strong className="cell-strong">{c.name || "Unnamed guest"}</strong>
                            <small className="cell-sub">
                              {c.phone}
                              {c.email ? ` · ${c.email}` : ""}
                            </small>
                          </td>
                          <td>
                            <StatusPill tone={c.tier === "gold" ? "amber" : c.tier === "silver" ? "neutral" : "green"}>{pretty(c.tier)}</StatusPill>
                          </td>
                          <td className="tnum">{c.visits}</td>
                          <td className="tnum">{formatPaise(c.total_spend_paise)}</td>
                          <td className="tnum">{c.points}</td>
                          <td>
                            <Button size="sm" variant="outline" onClick={() => openPoints(c)}>
                              Adjust points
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
        </>
      ) : null}

      {tab === "feedback" ? (
        <section className="section-card">
          <div className="section-card-head">
            <div>
              <h2>Guest feedback</h2>
              <p>
                {feedback
                  ? feedback.count
                    ? `${feedback.count} responses · average ${feedback.average_rating.toFixed(1)} / 5`
                    : "No feedback yet"
                  : "Loading…"}
              </p>
            </div>
          </div>
          <div className="section-card-body">
            {feedback === null ? (
              <div className="stack">
                {[0, 1, 2].map((i) => (
                  <Skeleton key={i} style={{ height: 54, borderRadius: 12 }} />
                ))}
              </div>
            ) : feedback.feedback.length === 0 ? (
              <EmptyState icon="sparkle" title="No feedback yet" body="Feedback left from bills and the QR storefront appears here with its rating." />
            ) : (
              <div className="activity-list">
                {feedback.feedback.map((f) => (
                  <div key={f.id} className="activity-row" style={{ alignItems: "flex-start" }}>
                    <div className="activity-main">
                      <strong>
                        {f.customer_name || "Guest"} · {f.rating}/5
                      </strong>
                      <small>{f.phone ?? "No phone"}</small>
                      {f.comment ? <span className="activity-detail">{f.comment}</span> : null}
                    </div>
                    <span className="activity-side">{formatDate(f.created_at, true)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      ) : null}

      <Sheet
        open={bookingOpen}
        onClose={() => setBookingOpen(false)}
        title="New reservation"
        eyebrow="Reservations"
        footer={
          <div className="cluster" style={{ justifyContent: "flex-end" }}>
            <Button variant="ghost" onClick={() => setBookingOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="booking-form" loading={booking}>
              Create booking
            </Button>
          </div>
        }
      >
        <form id="booking-form" className="form-stack" onSubmit={createBooking}>
          {bError ? <Notice kind="error">{bError}</Notice> : null}
          <div className="form-grid-2">
            <label className="field">
              <span className="field-label">Guest name</span>
              <input className="input" value={bName} onChange={(e) => setBName(e.target.value)} maxLength={100} required />
            </label>
            <label className="field">
              <span className="field-label">Phone</span>
              <input className="input" inputMode="numeric" maxLength={10} value={bPhone} onChange={(e) => setBPhone(e.target.value.replace(/\D/g, ""))} required />
            </label>
          </div>
          <div className="form-grid-2">
            <label className="field">
              <span className="field-label">Date</span>
              <input className="input" type="date" value={bDate} onChange={(e) => setBDate(e.target.value)} required />
            </label>
            <label className="field">
              <span className="field-label">Slot</span>
              <select className="select" value={bSlot} onChange={(e) => setBSlot(e.target.value)} required>
                <option value="">Choose a slot</option>
                {slots.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.start_time}–{s.end_time})
                  </option>
                ))}
              </select>
              {slots.length === 0 ? <span className="field-hint">No active slots yet — add one in Settings.</span> : null}
            </label>
          </div>
          <div className="form-grid-2">
            <label className="field">
              <span className="field-label">Party size</span>
              <input className="input" type="number" min={1} max={50} value={bParty} onChange={(e) => setBParty(e.target.value)} required />
            </label>
            <label className="field">
              <span className="field-label">Deposit (₹, optional)</span>
              <input className="input" type="number" min={0} step="0.01" value={bDeposit} onChange={(e) => setBDeposit(e.target.value)} />
            </label>
          </div>
          <label className="field">
            <span className="field-label">Notes</span>
            <textarea className="textarea" rows={2} maxLength={500} placeholder="Allergies, celebration, seating preference" value={bNotes} onChange={(e) => setBNotes(e.target.value)} />
          </label>
        </form>
      </Sheet>

      <Sheet
        open={addCustOpen}
        onClose={() => setAddCustOpen(false)}
        title="Add customer"
        eyebrow="CRM"
        footer={
          <div className="cluster" style={{ justifyContent: "flex-end" }}>
            <Button variant="ghost" onClick={() => setAddCustOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="customer-form" loading={savingCust}>
              Save customer
            </Button>
          </div>
        }
      >
        <form id="customer-form" className="form-stack" onSubmit={addCustomer}>
          {cError ? <Notice kind="error">{cError}</Notice> : null}
          <label className="field">
            <span className="field-label">Name</span>
            <input className="input" value={cName} onChange={(e) => setCName(e.target.value)} maxLength={100} />
          </label>
          <div className="form-grid-2">
            <label className="field">
              <span className="field-label">Phone</span>
              <input className="input" inputMode="numeric" maxLength={10} value={cPhone} onChange={(e) => setCPhone(e.target.value.replace(/\D/g, ""))} required />
            </label>
            <label className="field">
              <span className="field-label">Email (optional)</span>
              <input className="input" type="email" value={cEmail} onChange={(e) => setCEmail(e.target.value)} />
            </label>
          </div>
          <label className="cluster" style={{ gap: 8, cursor: "pointer" }}>
            <input type="checkbox" checked={cConsent} onChange={(e) => setCConsent(e.target.checked)} />
            <span>Customer agrees to marketing messages</span>
          </label>
        </form>
      </Sheet>

      <Sheet
        open={Boolean(pointsFor)}
        onClose={() => setPointsFor(null)}
        title={pointsFor ? `Adjust points — ${pointsFor.name || pointsFor.phone}` : "Adjust points"}
        eyebrow="Loyalty"
        footer={
          <div className="cluster" style={{ justifyContent: "flex-end" }}>
            <Button variant="ghost" onClick={() => setPointsFor(null)}>
              Cancel
            </Button>
            <Button type="submit" form="points-form" loading={savingPoints}>
              Apply adjustment
            </Button>
          </div>
        }
      >
        <form id="points-form" className="form-stack" onSubmit={adjustPoints}>
          {pointsError ? <Notice kind="error">{pointsError}</Notice> : null}
          <p className="field-hint" style={{ margin: 0 }}>
            Current balance: <strong>{pointsFor ? pointsFor.points : 0} points</strong>. Positive numbers add points; negative numbers deduct.
          </p>
          <label className="field">
            <span className="field-label">Points delta</span>
            <input className="input" type="number" step={1} value={delta} onChange={(e) => setDelta(e.target.value)} placeholder="e.g. 50 or -25" required />
          </label>
          <label className="field">
            <span className="field-label">Reason note</span>
            <input className="input" value={pointsNote} onChange={(e) => setPointsNote(e.target.value)} maxLength={300} placeholder="Goodwill, correction, event bonus" />
          </label>
        </form>
      </Sheet>
    </div>
  );
}
