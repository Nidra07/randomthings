"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Button, Notice } from "@/components/ui";
import { api, messageFor } from "@/lib/client";

export default function InviteAcceptPage() {
  const params = useParams<{ token: string }>();
  const token = params?.token ?? "";
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function accept(event: FormEvent) {
    event.preventDefault();
    if (password.length < 8) {
      setError("Password needs at least 8 characters.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await api("/invitations/accept", {
        method: "POST",
        body: { token, name: name.trim() || undefined, password },
      });
      setDone(true);
    } catch (err) {
      setError(messageFor(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <main className="auth-page">
      <div className="auth-card">
        <span className="eyebrow">Invitation</span>
        <h1 className="auth-title">Join your team on Restro OS.</h1>
        {done ? (
          <>
            <Notice kind="success">You are in. Sign in with your phone or email and the password you just set.</Notice>
            <div style={{ marginTop: 16 }}>
              <Link href="/login" className="btn btn-primary btn-block">
                Go to sign in
              </Link>
            </div>
          </>
        ) : (
          <>
            <p className="auth-sub">Set your name and a password to accept this invitation.</p>
            <form className="form-stack" onSubmit={accept}>
              {error ? <Notice kind="error">{error}</Notice> : null}
              <label className="field">
                <span className="field-label">Your name</span>
                <input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={100} placeholder="Optional if already on file" />
              </label>
              <label className="field">
                <span className="field-label">Password</span>
                <input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} minLength={8} maxLength={200} required />
              </label>
              <Button type="submit" loading={saving} className="btn-block">
                Accept invitation
              </Button>
            </form>
          </>
        )}
      </div>
    </main>
  );
}
