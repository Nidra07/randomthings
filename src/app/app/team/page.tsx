"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Icon } from "@/components/icons";
import { Button, EmptyState, Notice, PageHeading, Sheet, Skeleton, StatusPill, formatDate } from "@/components/ui";
import { pretty } from "@/components/platform/helpers";
import { api, messageFor } from "@/lib/client";

type Staff = {
  id: string;
  user_id: string;
  role: string;
  active: number;
  has_pin: number;
  locked_until: string | null;
  name: string;
  email: string | null;
  phone: string;
  created_at: string;
};

type Invitation = {
  id: string;
  phone: string | null;
  email: string | null;
  role: string;
  expires_at: string;
  accepted_at: string | null;
  revoked_at: string | null;
  created_at: string;
};

const ROLES = ["owner", "manager", "cashier", "waiter", "kitchen"] as const;

function invitationState(inv: Invitation): { label: string; tone: "green" | "amber" | "red" | "neutral" } {
  if (inv.accepted_at) return { label: "Accepted", tone: "green" };
  if (inv.revoked_at) return { label: "Revoked", tone: "neutral" };
  if (new Date(inv.expires_at).getTime() < Date.now()) return { label: "Expired", tone: "amber" };
  return { label: "Pending", tone: "amber" };
}

export default function TeamPage() {
  const [staff, setStaff] = useState<Staff[] | null>(null);
  const [invites, setInvites] = useState<Invitation[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [inviteLink, setInviteLink] = useState<string | null>(null);

  const [addOpen, setAddOpen] = useState(false);
  const [addName, setAddName] = useState("");
  const [addPhone, setAddPhone] = useState("");
  const [addEmail, setAddEmail] = useState("");
  const [addPassword, setAddPassword] = useState("");
  const [addRole, setAddRole] = useState("waiter");
  const [addPin, setAddPin] = useState("");
  const [addError, setAddError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const [editing, setEditing] = useState<Staff | null>(null);
  const [editRole, setEditRole] = useState("waiter");
  const [editPin, setEditPin] = useState("");
  const [editActive, setEditActive] = useState(true);
  const [editError, setEditError] = useState<string | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);

  const [invPhone, setInvPhone] = useState("");
  const [invEmail, setInvEmail] = useState("");
  const [invRole, setInvRole] = useState("waiter");
  const [inviting, setInviting] = useState(false);
  const [revoking, setRevoking] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [s, i] = await Promise.all([api<Staff[]>("/staff"), api<Invitation[]>("/invitations")]);
      setStaff(s);
      setInvites(i);
      setError(null);
    } catch (err) {
      setError(messageFor(err));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const activeCount = useMemo(() => (staff ?? []).filter((s) => s.active).length, [staff]);
  const pinCount = useMemo(() => (staff ?? []).filter((s) => s.has_pin).length, [staff]);
  const pendingInvites = useMemo(
    () => (invites ?? []).filter((i) => !i.accepted_at && !i.revoked_at && new Date(i.expires_at).getTime() >= Date.now()).length,
    [invites]
  );

  function openAdd() {
    setAddName("");
    setAddPhone("");
    setAddEmail("");
    setAddPassword("");
    setAddRole("waiter");
    setAddPin("");
    setAddError(null);
    setAddOpen(true);
  }

  async function addStaff(event: FormEvent) {
    event.preventDefault();
    if (addName.trim().length < 2) return setAddError("Name needs at least 2 characters.");
    if (!/^\d{10}$/.test(addPhone.trim())) return setAddError("Enter a 10-digit phone number.");
    if (addPassword.length < 8) return setAddError("Temporary password needs at least 8 characters.");
    if (addPin && !/^\d{4,8}$/.test(addPin)) return setAddError("Manager PIN must be 4 to 8 digits.");
    setAdding(true);
    setAddError(null);
    try {
      await api("/staff", {
        method: "POST",
        body: {
          name: addName.trim(),
          phone: addPhone.trim(),
          email: addEmail.trim() || undefined,
          password: addPassword,
          role: addRole,
          pin: addPin || undefined,
        },
      });
      setAddOpen(false);
      setNotice({ kind: "success", text: `${addName.trim()} added as ${pretty(addRole).toLowerCase()}.` });
      await load();
    } catch (err) {
      setAddError(messageFor(err));
    } finally {
      setAdding(false);
    }
  }

  function openEdit(member: Staff) {
    setEditing(member);
    setEditRole(member.role);
    setEditPin("");
    setEditActive(Boolean(member.active));
    setEditError(null);
  }

  async function saveEdit(event: FormEvent) {
    event.preventDefault();
    if (!editing) return;
    if (editPin && !/^\d{4,8}$/.test(editPin)) return setEditError("Manager PIN must be 4 to 8 digits.");
    setSavingEdit(true);
    setEditError(null);
    try {
      await api(`/staff/${editing.id}`, {
        method: "PATCH",
        body: {
          role: editRole,
          active: editActive,
          ...(editPin ? { pin: editPin } : {}),
        },
      });
      setEditing(null);
      setNotice({ kind: "success", text: `${editing.name} updated.` });
      await load();
    } catch (err) {
      setEditError(messageFor(err));
    } finally {
      setSavingEdit(false);
    }
  }

  async function sendInvite(event: FormEvent) {
    event.preventDefault();
    if (!/^\d{10}$/.test(invPhone.trim()) && !/.+@.+\..+/.test(invEmail.trim())) {
      setNotice({ kind: "error", text: "Enter a 10-digit phone number or a valid email address." });
      return;
    }
    setInviting(true);
    setNotice(null);
    try {
      const res = await api<{ token: string }>("/invitations", {
        method: "POST",
        body: {
          phone: invPhone.trim() || undefined,
          email: invEmail.trim() || undefined,
          role: invRole,
        },
      });
      setInviteLink(`${window.location.origin}/invite/${res.token}`);
      setInvPhone("");
      setInvEmail("");
      setNotice({ kind: "success", text: `Invitation created for ${pretty(invRole).toLowerCase()}. Share the link below before it expires.` });
      await load();
    } catch (err) {
      setNotice({ kind: "error", text: messageFor(err) });
    } finally {
      setInviting(false);
    }
  }

  async function revoke(inv: Invitation) {
    setRevoking(inv.id);
    setNotice(null);
    try {
      await api(`/invitations/${inv.id}`, { method: "DELETE" });
      setNotice({ kind: "success", text: "Invitation revoked." });
      await load();
    } catch (err) {
      setNotice({ kind: "error", text: messageFor(err) });
    } finally {
      setRevoking(null);
    }
  }

  async function copyLink() {
    if (!inviteLink) return;
    try {
      await navigator.clipboard.writeText(inviteLink);
      setNotice({ kind: "success", text: "Invite link copied." });
    } catch {
      setNotice({ kind: "error", text: "Could not copy automatically — select the link and copy it." });
    }
  }

  return (
    <div>
      <PageHeading
        eyebrow="People"
        title="Team"
        description="Add staff, set roles and manager PINs, send invitations and deactivate access without deleting history."
        actions={
          <Button icon="plus" onClick={openAdd}>
            Add staff
          </Button>
        }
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
      {inviteLink ? (
        <div style={{ marginBottom: 16 }}>
          <Notice kind="info">
            <div className="cluster" style={{ gap: 10, flexWrap: "wrap" }}>
              <span>
                Invite link: <strong style={{ overflowWrap: "anywhere" }}>{inviteLink}</strong>
              </span>
              <Button size="sm" variant="outline" onClick={() => void copyLink()}>
                Copy link
              </Button>
            </div>
          </Notice>
        </div>
      ) : null}

      <div className="stat-grid">
        <div className="stat-card">
          <span className="stat-label">Team members</span>
          <strong className="stat-value tnum">{staff ? staff.length : "—"}</strong>
          <span className="stat-sub">{activeCount} active</span>
        </div>
        <div className="stat-card stat-card-accent">
          <span className="stat-label">Manager PINs set</span>
          <strong className="stat-value tnum">{staff ? pinCount : "—"}</strong>
          <span className="stat-sub">PIN required for discounts and voids</span>
        </div>
        <div className="stat-card">
          <span className="stat-label">Pending invitations</span>
          <strong className="stat-value tnum">{invites ? pendingInvites : "—"}</strong>
          <span className="stat-sub">Expire after 7 days</span>
        </div>
      </div>

      <div className="dash-grid">
        <section className="section-card">
          <div className="section-card-head">
            <div>
              <h2>Staff members</h2>
              <p>{staff ? `${staff.length} people` : "Loading…"}</p>
            </div>
          </div>
          <div className="section-card-body">
            {staff === null ? (
              <div className="stack">
                {[0, 1, 2].map((i) => (
                  <Skeleton key={i} style={{ height: 56, borderRadius: 12 }} />
                ))}
              </div>
            ) : staff.length === 0 ? (
              <EmptyState icon="users" title="No staff yet" body="Add your first team member to give them a role and optional manager PIN." />
            ) : (
              <div className="table-scroll">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Name</th>
                      <th>Role</th>
                      <th>PIN</th>
                      <th>Status</th>
                      <th aria-label="Actions" />
                    </tr>
                  </thead>
                  <tbody>
                    {staff.map((m) => (
                      <tr key={m.id}>
                        <td>
                          <strong className="cell-strong">{m.name}</strong>
                          <small className="cell-sub">{m.email ?? m.phone}</small>
                        </td>
                        <td>
                          <StatusPill tone={m.role === "owner" ? "amber" : "neutral"}>{pretty(m.role)}</StatusPill>
                        </td>
                        <td>{m.has_pin ? <StatusPill tone="green">Set</StatusPill> : <span className="muted">Not set</span>}</td>
                        <td>
                          <StatusPill tone={m.active ? "green" : "red"}>{m.active ? "Active" : "Deactivated"}</StatusPill>
                          {m.locked_until ? <small className="cell-sub">PIN locked</small> : null}
                        </td>
                        <td>
                          <Button size="sm" variant="outline" icon="settings" onClick={() => openEdit(m)}>
                            Edit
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

        <div className="stack">
          <section className="section-card">
            <div className="section-card-head">
              <div>
                <h2>Invite a team member</h2>
                <p>Send a one-time link so they can set their own password</p>
              </div>
            </div>
            <div className="section-card-body">
              <form className="form-stack" onSubmit={sendInvite}>
                <label className="field">
                  <span className="field-label">Phone (10 digits)</span>
                  <input className="input" inputMode="numeric" maxLength={10} value={invPhone} onChange={(e) => setInvPhone(e.target.value.replace(/\D/g, ""))} />
                </label>
                <label className="field">
                  <span className="field-label">or Email</span>
                  <input className="input" type="email" value={invEmail} onChange={(e) => setInvEmail(e.target.value)} />
                </label>
                <label className="field">
                  <span className="field-label">Role</span>
                  <select className="select" value={invRole} onChange={(e) => setInvRole(e.target.value)}>
                    {ROLES.map((r) => (
                      <option key={r} value={r}>
                        {pretty(r)}
                      </option>
                    ))}
                  </select>
                </label>
                <div>
                  <Button type="submit" icon="mail" loading={inviting}>
                    Create invitation
                  </Button>
                </div>
              </form>
            </div>
          </section>

          <section className="section-card">
            <div className="section-card-head">
              <div>
                <h2>Invitations</h2>
                <p>{invites ? `${invites.length} sent` : "Loading…"}</p>
              </div>
            </div>
            <div className="section-card-body">
              {invites === null ? (
                <p className="muted">Loading invitations…</p>
              ) : invites.length === 0 ? (
                <EmptyState icon="mail" title="No invitations yet" body="Invitations you create appear here until they are accepted or revoked." />
              ) : (
                <div className="activity-list">
                  {invites.map((inv) => {
                    const state = invitationState(inv);
                    const open = state.label === "Pending";
                    return (
                      <div key={inv.id} className="activity-row">
                        <div className="activity-main">
                          <strong>{inv.email ?? inv.phone ?? "No contact"}</strong>
                          <small>
                            {pretty(inv.role)} · sent {formatDate(inv.created_at)} · expires {formatDate(inv.expires_at)}
                          </small>
                        </div>
                        <div className="activity-side" style={{ display: "flex", gap: 8, alignItems: "center" }}>
                          <StatusPill tone={state.tone}>{state.label}</StatusPill>
                          {open ? (
                            <Button size="sm" variant="ghost" icon="x" loading={revoking === inv.id} onClick={() => void revoke(inv)}>
                              Revoke
                            </Button>
                          ) : null}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </section>
        </div>
      </div>

      <Sheet
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title="Add staff member"
        eyebrow="Team"
        footer={
          <div className="cluster" style={{ justifyContent: "flex-end" }}>
            <Button variant="ghost" onClick={() => setAddOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="add-staff-form" loading={adding}>
              Add to team
            </Button>
          </div>
        }
      >
        <form id="add-staff-form" className="form-stack" onSubmit={addStaff}>
          {addError ? <Notice kind="error">{addError}</Notice> : null}
          <label className="field">
            <span className="field-label">Full name</span>
            <input className="input" value={addName} onChange={(e) => setAddName(e.target.value)} maxLength={100} required />
          </label>
          <div className="form-grid-2">
            <label className="field">
              <span className="field-label">Phone</span>
              <input className="input" inputMode="numeric" maxLength={10} value={addPhone} onChange={(e) => setAddPhone(e.target.value.replace(/\D/g, ""))} required />
            </label>
            <label className="field">
              <span className="field-label">Email (optional)</span>
              <input className="input" type="email" value={addEmail} onChange={(e) => setAddEmail(e.target.value)} maxLength={120} />
            </label>
          </div>
          <label className="field">
            <span className="field-label">Temporary password</span>
            <input className="input" type="password" value={addPassword} onChange={(e) => setAddPassword(e.target.value)} minLength={8} maxLength={200} required />
            <span className="field-hint">At least 8 characters. They can sign in with phone and this password.</span>
          </label>
          <div className="form-grid-2">
            <label className="field">
              <span className="field-label">Role</span>
              <select className="select" value={addRole} onChange={(e) => setAddRole(e.target.value)}>
                {ROLES.map((r) => (
                  <option key={r} value={r}>
                    {pretty(r)}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span className="field-label">Manager PIN (optional)</span>
              <input className="input" inputMode="numeric" maxLength={8} value={addPin} onChange={(e) => setAddPin(e.target.value.replace(/\D/g, ""))} />
              <span className="field-hint">4–8 digits for discounts and voids.</span>
            </label>
          </div>
        </form>
      </Sheet>

      <Sheet
        open={Boolean(editing)}
        onClose={() => setEditing(null)}
        title={editing ? `Edit ${editing.name}` : "Edit staff"}
        eyebrow="Role and access"
        footer={
          <div className="cluster" style={{ justifyContent: "flex-end" }}>
            <Button variant="ghost" onClick={() => setEditing(null)}>
              Cancel
            </Button>
            <Button type="submit" form="edit-staff-form" loading={savingEdit}>
              Save changes
            </Button>
          </div>
        }
      >
        <form id="edit-staff-form" className="form-stack" onSubmit={saveEdit}>
          {editError ? <Notice kind="error">{editError}</Notice> : null}
          <label className="field">
            <span className="field-label">Role</span>
            <select className="select" value={editRole} onChange={(e) => setEditRole(e.target.value)}>
              {ROLES.map((r) => (
                <option key={r} value={r}>
                  {pretty(r)}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="field-label">{editing?.has_pin ? "Reset manager PIN" : "Set manager PIN"}</span>
            <input className="input" inputMode="numeric" maxLength={8} placeholder={editing?.has_pin ? "Leave blank to keep current PIN" : "4–8 digits"} value={editPin} onChange={(e) => setEditPin(e.target.value.replace(/\D/g, ""))} />
            <span className="field-hint">Saving a new PIN also clears any lockout.</span>
          </label>
          <label className="field">
            <span className="field-label">Access</span>
            <select className="select" value={editActive ? "1" : "0"} onChange={(e) => setEditActive(e.target.value === "1")}>
              <option value="1">Active</option>
              <option value="0">Deactivated — signs the member out everywhere</option>
            </select>
          </label>
        </form>
      </Sheet>
    </div>
  );
}
