"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Icon } from "@/components/icons";
import { Button, EmptyState, Notice, PageHeading, Skeleton, StatusPill, cx, formatTime } from "@/components/ui";
import { api, messageFor } from "@/lib/client";
import { can, useSession } from "@/components/app/session";

type KotLine = {
  id: string;
  item_name: string;
  qty: number;
  modifiers_json: string;
  notes: string | null;
};

type Kot = {
  id: string;
  kot_number: string;
  order_number: string;
  channel: string;
  token_number: number | null;
  table_name: string | null;
  station_id: string | null;
  station_name: string | null;
  order_status: string;
  order_notes: string | null;
  status: "queued" | "preparing" | "ready" | "done" | "cancelled";
  created_at: string;
  started_at: string | null;
  ready_at: string | null;
  lines: KotLine[];
};

type Station = { id: string; name: string; kind: string };

const DELAY_MINUTES = 15;

function parseModifiers(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((m) => (typeof m === "string" ? m : m?.name ?? "")).filter(Boolean);
  } catch {
    return [];
  }
}

function elapsedLabel(iso: string, now: number): string {
  const mins = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60000));
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  return `${Math.floor(mins / 60)}h ${mins % 60}m ago`;
}

function minutesSince(iso: string, now: number): number {
  return Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60000));
}

export default function KitchenPage() {
  const session = useSession();
  const [kots, setKots] = useState<Kot[]>([]);
  const [stations, setStations] = useState<Station[]>([]);
  const [stationId, setStationId] = useState("");
  const [tab, setTab] = useState<"active" | "all">("active");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const mayMove = can(session, "orders.update_status");

  const load = useCallback(async () => {
    try {
      const query = new URLSearchParams();
      query.set("status", tab === "all" ? "all" : "active");
      if (stationId) query.set("stationId", stationId);
      const res = await api<{ kots: Kot[]; stations: Station[] }>(`/kots?${query.toString()}`);
      setKots(res.kots);
      setStations(res.stations);
      setError(null);
    } catch (err) {
      setError(messageFor(err));
    } finally {
      setLoading(false);
    }
  }, [tab, stationId]);

  useEffect(() => {
    setLoading(true);
    void load();
  }, [load]);

  useEffect(() => {
    const timer = window.setInterval(() => void load(), 15000);
    return () => window.clearInterval(timer);
  }, [load]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, []);

  async function move(kot: Kot, status: "preparing" | "ready" | "done") {
    setBusyId(kot.id);
    setNotice(null);
    try {
      await api(`/kots/${kot.id}`, { method: "PATCH", body: { status } });
      setNotice({ kind: "success", text: `${kot.kot_number} marked ${status}.` });
      await load();
    } catch (err) {
      setNotice({ kind: "error", text: messageFor(err) });
    } finally {
      setBusyId(null);
    }
  }

  const delayedCount = useMemo(
    () => kots.filter((k) => (k.status === "queued" || k.status === "preparing") && minutesSince(k.created_at, now) >= DELAY_MINUTES).length,
    [kots, now]
  );

  return (
    <>
      <PageHeading
        eyebrow="Kitchen display"
        title="The pass, by station"
        description="Tickets appear the moment an order is fired. Start a dish, mark it ready, then clear it from the pass."
        actions={
          <Button variant="outline" icon="refresh" onClick={() => void load()}>
            Refresh
          </Button>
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

      <div className="kds-toolbar">
        <div className="segmented" role="tablist" aria-label="Ticket status">
          <button type="button" role="tab" aria-selected={tab === "active"} className={cx("seg-btn", tab === "active" && "active")} onClick={() => setTab("active")}>
            Live
          </button>
          <button type="button" role="tab" aria-selected={tab === "all"} className={cx("seg-btn", tab === "all" && "active")} onClick={() => setTab("all")}>
            All today
          </button>
        </div>
        <div className="chip-row" role="group" aria-label="Station filter">
          <button type="button" className={cx("chip", !stationId && "active")} onClick={() => setStationId("")}>
            All stations
          </button>
          {stations.map((station) => (
            <button
              key={station.id}
              type="button"
              className={cx("chip", stationId === station.id && "active")}
              onClick={() => setStationId(station.id)}
            >
              {station.name}
            </button>
          ))}
        </div>
        {delayedCount > 0 ? (
          <span className="kds-delayed-count">
            <Icon name="alert" size={16} /> {delayedCount} delayed over {DELAY_MINUTES}m
          </span>
        ) : null}
      </div>

      {!mayMove ? (
        <Notice kind="info">Your role can view tickets but cannot move them. Ask a manager or kitchen lead.</Notice>
      ) : null}

      {loading && kots.length === 0 ? (
        <div className="kds-grid">
          {[0, 1, 2].map((n) => (
            <Skeleton key={n} className="kds-skeleton" />
          ))}
        </div>
      ) : kots.length === 0 ? (
        <EmptyState
          icon="chef"
          title="The pass is clear"
          body="No tickets are waiting. Fire an order from the floor map and it will show up here."
        />
      ) : (
        <div className="kds-grid">
          {kots.map((kot) => {
            const isDelayed = (kot.status === "queued" || kot.status === "preparing") && minutesSince(kot.created_at, now) >= DELAY_MINUTES;
            const where = kot.table_name || (kot.token_number ? `Token ${kot.token_number}` : kot.channel.replace("_", " "));
            return (
              <article key={kot.id} className={cx("ticket", isDelayed && "delayed", kot.status === "ready" && "ready", kot.status === "done" && "done")}>
                <header className="ticket-head">
                  <div>
                    <p className="ticket-num">{kot.kot_number}</p>
                    <p className="ticket-meta">
                      {where} · {kot.order_number}
                    </p>
                  </div>
                  <div className="ticket-side">
                    <StatusPill tone={kot.status === "ready" ? "green" : kot.status === "preparing" ? "amber" : kot.status === "queued" ? "ink" : "neutral"}>
                      {kot.status === "queued" ? "New" : kot.status === "preparing" ? "Cooking" : kot.status === "ready" ? "Ready" : "Done"}
                    </StatusPill>
                    <span className="ticket-timer tnum" title={`Fired ${formatTime(kot.created_at)}`}>
                      <Icon name="clock" size={14} /> {elapsedLabel(kot.created_at, now)}
                    </span>
                  </div>
                </header>
                {kot.station_name ? <p className="ticket-station">{kot.station_name}</p> : null}
                <ul className="ticket-lines">
                  {kot.lines.map((line) => {
                    const mods = parseModifiers(line.modifiers_json);
                    return (
                      <li key={line.id} className="ticket-line">
                        <span className="ticket-qty tnum">{line.qty}×</span>
                        <div>
                          <strong>{line.item_name}</strong>
                          {mods.length > 0 ? <small>{mods.join(", ")}</small> : null}
                          {line.notes ? <small className="ticket-line-note">{line.notes}</small> : null}
                        </div>
                      </li>
                    );
                  })}
                </ul>
                {kot.order_notes ? (
                  <p className="ticket-order-note">
                    <Icon name="alert" size={14} /> {kot.order_notes}
                  </p>
                ) : null}
                {isDelayed ? (
                  <p className="ticket-delay">
                    <Icon name="alert" size={14} /> Delayed {minutesSince(kot.created_at, now)}m
                  </p>
                ) : null}
                <footer className="ticket-foot">
                  {kot.status === "queued" ? (
                    <Button size="sm" icon="fire" loading={busyId === kot.id} disabled={!mayMove} onClick={() => void move(kot, "preparing")}>
                      Start cooking
                    </Button>
                  ) : kot.status === "preparing" ? (
                    <Button size="sm" icon="check" loading={busyId === kot.id} disabled={!mayMove} onClick={() => void move(kot, "ready")}>
                      Mark ready
                    </Button>
                  ) : kot.status === "ready" ? (
                    <Button size="sm" variant="outline" icon="check" loading={busyId === kot.id} disabled={!mayMove} onClick={() => void move(kot, "done")}>
                      Clear from pass
                    </Button>
                  ) : (
                    <span className="ticket-done-time">{kot.ready_at ? `Ready ${formatTime(kot.ready_at)}` : "Closed"}</span>
                  )}
                </footer>
              </article>
            );
          })}
        </div>
      )}
    </>
  );
}
