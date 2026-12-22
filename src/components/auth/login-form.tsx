"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Icon } from "@/components/icons";
import { Button, Logo, Notice } from "@/components/ui";
import { api, messageFor } from "@/lib/client";
import { useDemoAccounts } from "./use-demo-accounts";

type LoginResponse = {
  user: { id: string; name: string; email: string | null; phone: string | null; is_platform_admin: number };
  memberships: { id: string; role: string; restaurant?: { name?: string } }[];
};

type FieldErrors = { identifier?: string; password?: string };

export function LoginForm({ surface }: { surface: "app" | "platform" }) {
  const router = useRouter();
  const isPlatform = surface === "platform";
  const demoAccounts = useDemoAccounts(surface);
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [filled, setFilled] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next: FieldErrors = {};
    if (identifier.trim().length < 3) next.identifier = isPlatform ? "Enter the admin email or phone." : "Enter your email or 10-digit phone.";
    if (!password) next.password = "Enter your password.";
    setErrors(next);
    setServerError(null);
    if (Object.keys(next).length > 0) return;

    setLoading(true);
    try {
      const res = await api<LoginResponse>("/auth/login", { method: "POST", body: { identifier: identifier.trim(), password } });
      if (isPlatform) {
        if (!res.user.is_platform_admin) {
          await api("/auth/logout", { method: "POST" }).catch(() => undefined);
          setServerError("This account is not a platform admin. Use the staff login for restaurant accounts.");
          return;
        }
        router.replace("/platform");
      } else {
        if (res.memberships.length === 0 && !res.user.is_platform_admin) {
          await api("/auth/logout", { method: "POST" }).catch(() => undefined);
          setServerError("No active restaurant is linked to this account.");
          return;
        }
        router.replace(res.memberships.length > 0 ? "/app" : "/platform");
      }
      router.refresh();
    } catch (error) {
      const message = messageFor(error);
      setServerError(message === "Invalid credentials" ? "That email or phone and password do not match. Check both and try again." : message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <h1 className="auth-title">{isPlatform ? "Platform console sign in." : "Welcome back to the pass."}</h1>
      <p className="auth-sub">
        {isPlatform
          ? "Use a platform admin account to see tenants, MRR, GMV and plan mix."
          : "Sign in with your restaurant account to open the floor, kitchen and billing screens."}
      </p>

      <form className="form-stack" onSubmit={onSubmit} noValidate>
        {serverError ? <Notice kind="error">{serverError}</Notice> : null}
        {filled ? <Notice kind="info">{filled}</Notice> : null}

        <label className="field">
          <span className="field-label">{isPlatform ? "Admin email or phone" : "Email or phone"}</span>
          <div className="input-wrap">
            <span className="input-icon">
              <Icon name="mail" size={18} />
            </span>
            <input
              className="input"
              name="identifier"
              autoComplete="username"
              inputMode="email"
              placeholder={isPlatform ? "admin@restro.test" : "owner@spiceroute.test"}
              value={identifier}
              onChange={(event) => setIdentifier(event.target.value)}
              aria-invalid={errors.identifier ? "true" : undefined}
              aria-describedby={errors.identifier ? "identifier-error" : undefined}
            />
          </div>
          {errors.identifier ? (
            <span id="identifier-error" className="field-error">
              {errors.identifier}
            </span>
          ) : null}
        </label>

        <label className="field">
          <span className="field-label">Password</span>
          <div className="input-wrap">
            <span className="input-icon">
              <Icon name="lock" size={18} />
            </span>
            <input
              className="input"
              name="password"
              type={showPassword ? "text" : "password"}
              autoComplete="current-password"
              placeholder="Your password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              aria-invalid={errors.password ? "true" : undefined}
              aria-describedby={errors.password ? "password-error" : undefined}
            />
            <button
              type="button"
              className="input-action"
              aria-label={showPassword ? "Hide password" : "Show password"}
              onClick={() => setShowPassword((value) => !value)}
            >
              <Icon name={showPassword ? "eye-off" : "eye"} size={18} />
            </button>
          </div>
          {errors.password ? (
            <span id="password-error" className="field-error">
              {errors.password}
            </span>
          ) : null}
        </label>

        <Button type="submit" size="lg" className="btn-block" loading={loading}>
          {loading ? "Signing in…" : isPlatform ? "Open platform console" : "Sign in"}
        </Button>
      </form>

      {demoAccounts.length > 0 ? (
        <div className="demo-box">
          <div className="demo-box-head">
            <strong>Demo accounts</strong>
            <small className="hint">Tap to fill the form</small>
          </div>
          <div className="demo-accounts">
            {demoAccounts.map((account) => (
              <button
                key={account.id}
                type="button"
                className="demo-chip"
                onClick={() => {
                  setIdentifier(account.identifier);
                  setPassword(account.password);
                  setErrors({});
                  setServerError(null);
                  setFilled(`Filled the ${account.label} login (${account.detail}). Press sign in.`);
                }}
              >
                <Icon name="sparkle" size={14} />
                {account.label}
                <small>{account.detail}</small>
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {isPlatform ? (
        <p className="auth-foot">
          Looking for the restaurant workspace? <Link href="/login">Staff login</Link>
        </p>
      ) : (
        <p className="auth-foot">
          New to Restro OS? <Link href="/signup">Create your restaurant</Link>
        </p>
      )}

      <div className="auth-trust">
        <span>
          <Icon name="shield" size={14} /> Tenant-scoped sessions
        </span>
        <span>
          <Icon name="lock" size={14} /> HttpOnly session cookie
        </span>
        <span>
          <Icon name="clock" size={14} /> Failed-login audit trail
        </span>
      </div>
      {!isPlatform ? (
        <p className="auth-foot" style={{ marginTop: 14 }}>
          <Logo compact /> <Link href="/platform/login">Platform admin sign in</Link>
        </p>
      ) : null}
    </>
  );
}
