"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Button, EmptyState, Notice, PageHeading, StatusPill, formatDate } from "@/components/ui";
import { api, messageFor } from "@/lib/client";

type Flag = {
  id: string;
  key: string;
  description: string;
  enabled: number;
  rollout_percent: number;
  updated_at: string;
};

export default function PlatformFlagsPage() {
  const [flags, setFlags] = useState<Flag[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [key, setKey] = useState("");
  const [description, setDescription] = useState("");
  const [rollout, setRollout] = useState("0");
  const [enabled, setEnabled] = useState(false);
  const [saving, setSaving] = useState(false);
  const [pendingKey, setPendingKey] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setFlags(await api<Flag[]>("/platform/feature-flags"));
      setError(null);
    } catch (err) {
      setError(messageFor(err));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function toggleFlag(flag: Flag) {
    setPendingKey(flag.key);
    setNotice(null);
    try {
      await api(`/platform/feature-flags/${encodeURIComponent(flag.key)}`, {
        method: "PUT",
        body: { description: flag.description, enabled: !flag.enabled, rolloutPercent: flag.rollout_percent },
      });
      setNotice({ kind: "success", text: `${flag.key} is now ${flag.enabled ? "off" : "on"}.` });
      await load();
    } catch (err) {
      setNotice({ kind: "error", text: messageFor(err) });
    } finally {
      setPendingKey(null);
    }
  }

  async function changeRollout(flag: Flag, value: number) {
    setPendingKey(flag.key);
    setNotice(null);
    try {
      await api(`/platform/feature-flags/${encodeURIComponent(flag.key)}`, {
        method: "PUT",
        body: { description: flag.description, enabled: Boolean(flag.enabled), rolloutPercent: value },
      });
      await load();
    } catch (err) {
      setNotice({ kind: "error", text: messageFor(err) });
    } finally {
      setPendingKey(null);
    }
  }

  async function createFlag(event: FormEvent) {
    event.preventDefault();
    const keyValue = key.trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9._-]{1,79}$/.test(keyValue)) {
      setNotice({ kind: "error", text: "Key must be 2–80 characters: letters, numbers, dots, dashes or underscores." });
      return;
    }
    const percent = Number(rollout);
    if (!Number.isInteger(percent) || percent < 0 || percent > 100) {
      setNotice({ kind: "error", text: "Rollout must be a whole number from 0 to 100." });
      return;
    }
    setSaving(true);
    setNotice(null);
    try {
      await api(`/platform/feature-flags/${encodeURIComponent(keyValue)}`, {
        method: "PUT",
        body: { description: description.trim(), enabled, rolloutPercent: percent },
      });
      setNotice({ kind: "success", text: `Flag ${keyValue} saved.` });
      setKey("");
      setDescription("");
      setRollout("0");
      setEnabled(false);
      await load();
    } catch (err) {
      setNotice({ kind: "error", text: messageFor(err) });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <PageHeading
        eyebrow="Platform controls"
        title="Feature flags"
        description="Roll out features gradually across tenants. Saved changes are audited and take effect on the next request."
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

      <div className="dash-grid">
        <section className="section-card">
          <div className="section-card-head">
            <div>
              <h2>All flags</h2>
              <p>{flags ? `${flags.length} flags configured` : "Loading…"}</p>
            </div>
          </div>
          <div className="section-card-body">
            {flags === null ? (
              <p className="muted">Loading flags…</p>
            ) : flags.length === 0 ? (
              <EmptyState icon="settings" title="No feature flags yet" body="Create your first flag on the right to roll a feature out to a percentage of restaurants." />
            ) : (
              <div className="activity-list">
                {flags.map((flag) => (
                  <div key={flag.id} className="activity-row" style={{ alignItems: "flex-start" }}>
                    <div className="activity-main">
                      <strong>{flag.key}</strong>
                      <small>{flag.description || "No description"}</small>
                      <small className="muted">Updated {formatDate(flag.updated_at, true)}</small>
                      <div className="cluster" style={{ marginTop: 8, gap: 8 }}>
                        {[0, 25, 50, 100].map((pct) => (
                          <button
                            key={pct}
                            type="button"
                            className={flag.rollout_percent === pct ? "btn btn-outline btn-sm seg-btn active" : "btn btn-outline btn-sm"}
                            aria-pressed={flag.rollout_percent === pct}
                            disabled={pendingKey === flag.key}
                            onClick={() => void changeRollout(flag, pct)}
                          >
                            {pct}%
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="activity-side" style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 8 }}>
                      <StatusPill tone={flag.enabled ? "green" : "neutral"}>{flag.enabled ? "On" : "Off"}</StatusPill>
                      <Button variant="outline" size="sm" loading={pendingKey === flag.key} onClick={() => void toggleFlag(flag)}>
                        {flag.enabled ? "Turn off" : "Turn on"}
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        <section className="section-card">
          <div className="section-card-head">
            <div>
              <h2>Create or update a flag</h2>
              <p>Reusing an existing key updates that flag</p>
            </div>
          </div>
          <div className="section-card-body">
            <form className="form-stack" onSubmit={createFlag}>
              <label className="field">
                <span className="field-label">Flag key</span>
                <input
                  className="input"
                  placeholder="e.g. ai_upsell_v2"
                  value={key}
                  maxLength={80}
                  onChange={(e) => setKey(e.target.value)}
                  required
                />
              </label>
              <label className="field">
                <span className="field-label">Description</span>
                <textarea
                  className="textarea"
                  rows={2}
                  maxLength={300}
                  placeholder="What this flag changes and who should get it"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                />
              </label>
              <label className="field">
                <span className="field-label">Rollout percent</span>
                <input
                  className="input"
                  type="number"
                  min={0}
                  max={100}
                  step={1}
                  inputMode="numeric"
                  value={rollout}
                  onChange={(e) => setRollout(e.target.value)}
                />
              </label>
              <label className="cluster" style={{ gap: 8, cursor: "pointer" }}>
                <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
                <span>Enabled for rollout group</span>
              </label>
              <div>
                <Button type="submit" icon="plus" loading={saving}>
                  Save flag
                </Button>
              </div>
            </form>
          </div>
        </section>
      </div>
    </div>
  );
}
