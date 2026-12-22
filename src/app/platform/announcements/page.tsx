"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Button, EmptyState, Notice, PageHeading, formatDate } from "@/components/ui";
import { api, messageFor } from "@/lib/client";

type Announcement = {
  id: string;
  title: string;
  body: string;
  created_at: string;
};

export default function PlatformAnnouncementsPage() {
  const [items, setItems] = useState<Announcement[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setItems(await api<Announcement[]>("/platform/announcements"));
      setError(null);
    } catch (err) {
      setError(messageFor(err));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function publish(event: FormEvent) {
    event.preventDefault();
    if (title.trim().length < 2) {
      setNotice({ kind: "error", text: "Title needs at least 2 characters." });
      return;
    }
    setSaving(true);
    setNotice(null);
    try {
      await api("/platform/announcements", {
        method: "POST",
        body: { title: title.trim(), body: body.trim() },
      });
      setNotice({ kind: "success", text: "Announcement published to every tenant." });
      setTitle("");
      setBody("");
      await load();
    } catch (err) {
      setNotice({ kind: "error", text: messageFor(err) });
    } finally {
      setSaving(false);
    }
  }

  async function remove(item: Announcement) {
    setDeleting(item.id);
    setNotice(null);
    try {
      await api(`/platform/announcements/${item.id}`, { method: "DELETE" });
      setNotice({ kind: "success", text: `Removed “${item.title}”.` });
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
        eyebrow="Communications"
        title="Announcements"
        description="Broadcast product news, maintenance windows and policy updates to restaurant teams."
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
              <h2>Published</h2>
              <p>{items ? `${items.length} announcements` : "Loading…"}</p>
            </div>
          </div>
          <div className="section-card-body">
            {items === null ? (
              <p className="muted">Loading announcements…</p>
            ) : items.length === 0 ? (
              <EmptyState icon="bell" title="No announcements yet" body="Write the first update on the right. Tenants see announcements in their app header." />
            ) : (
              <div className="stack">
                {items.map((item) => (
                  <article key={item.id} className="announcement-card">
                    <div className="cluster" style={{ justifyContent: "space-between", alignItems: "flex-start", gap: 12 }}>
                      <div style={{ minWidth: 0 }}>
                        <h3>{item.title}</h3>
                        <small className="muted">Published {formatDate(item.created_at, true)}</small>
                      </div>
                      <Button
                        variant="ghost"
                        size="sm"
                        icon="x"
                        loading={deleting === item.id}
                        onClick={() => void remove(item)}
                        aria-label={`Delete ${item.title}`}
                      >
                        Delete
                      </Button>
                    </div>
                    {item.body ? <p>{item.body}</p> : null}
                  </article>
                ))}
              </div>
            )}
          </div>
        </section>

        <section className="section-card">
          <div className="section-card-head">
            <div>
              <h2>New announcement</h2>
              <p>Sent to all active tenants</p>
            </div>
          </div>
          <div className="section-card-body">
            <form className="form-stack" onSubmit={publish}>
              <label className="field">
                <span className="field-label">Title</span>
                <input
                  className="input"
                  placeholder="e.g. New kitchen display shortcuts"
                  maxLength={120}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  required
                />
              </label>
              <label className="field">
                <span className="field-label">Message</span>
                <textarea
                  className="textarea"
                  rows={6}
                  maxLength={2000}
                  placeholder="What is changing, when, and what tenants need to do"
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                />
                <span className="field-hint">{body.length} / 2000 characters</span>
              </label>
              <div>
                <Button type="submit" icon="bell" loading={saving}>
                  Publish announcement
                </Button>
              </div>
            </form>
          </div>
        </section>
      </div>
    </div>
  );
}
