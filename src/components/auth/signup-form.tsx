"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { Icon } from "@/components/icons";
import { Button, Notice, formatPaise } from "@/components/ui";
import type { PlanCard } from "@/components/marketing/pricing";
import { api, messageFor } from "@/lib/client";

const STATE_CODES: [string, string][] = [
  ["29", "Karnataka"],
  ["27", "Maharashtra"],
  ["07", "Delhi NCR"],
  ["33", "Tamil Nadu"],
  ["36", "Telangana"],
  ["32", "Kerala"],
  ["08", "Rajasthan"],
  ["09", "Uttar Pradesh"],
  ["24", "Gujarat"],
  ["19", "West Bengal"],
];

type FormState = {
  restaurantName: string;
  ownerName: string;
  email: string;
  phone: string;
  password: string;
  city: string;
  stateCode: string;
  gstin: string;
  address: string;
  pincode: string;
  planCode: string;
};

type FieldErrors = Partial<Record<keyof FormState, string>>;

const INITIAL: FormState = {
  restaurantName: "",
  ownerName: "",
  email: "",
  phone: "",
  password: "",
  city: "",
  stateCode: "29",
  gstin: "",
  address: "",
  pincode: "",
  planCode: "",
};

export function SignupForm({ plans }: { plans: PlanCard[] }) {
  const router = useRouter();
  const [form, setForm] = useState<FormState>(INITIAL);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const wanted = new URLSearchParams(window.location.search).get("plan");
    setForm((current) => {
      if (wanted && plans.some((p) => p.code === wanted)) return { ...current, planCode: wanted };
      if (!current.planCode && plans.length > 0) {
        const featured = plans.find((p) => p.code === "growth") ?? plans[0];
        return { ...current, planCode: featured.code };
      }
      return current;
    });
  }, [plans]);

  function set<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((current) => ({ ...current, [key]: value }));
    if (errors[key]) setErrors((current) => ({ ...current, [key]: undefined }));
  }

  function validate(): FieldErrors {
    const next: FieldErrors = {};
    if (form.restaurantName.trim().length < 2) next.restaurantName = "Enter your restaurant name (at least 2 characters).";
    if (form.ownerName.trim().length < 2) next.ownerName = "Enter your full name.";
    if (form.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) next.email = "Enter a valid email address.";
    if (!/^\d{10}$/.test(form.phone.trim())) next.phone = "Enter a 10-digit mobile number.";
    if (form.password.length < 8) next.password = "Use at least 8 characters for your password.";
    if (form.gstin.trim() && form.gstin.trim().length !== 15) next.gstin = "GSTIN must be 15 characters (or leave it blank).";
    if (form.pincode.trim() && !/^\d{6}$/.test(form.pincode.trim())) next.pincode = "PIN code must be 6 digits.";
    return next;
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = validate();
    setErrors(next);
    setServerError(null);
    if (Object.keys(next).length > 0) return;
    setLoading(true);
    try {
      await api("/auth/signup", {
        method: "POST",
        body: {
          restaurantName: form.restaurantName.trim(),
          ownerName: form.ownerName.trim(),
          email: form.email.trim() || undefined,
          phone: form.phone.trim(),
          password: form.password,
          city: form.city.trim() || undefined,
          stateCode: form.stateCode,
          gstin: form.gstin.trim().toUpperCase() || undefined,
          address: form.address.trim() || undefined,
          pincode: form.pincode.trim() || undefined,
          planCode: form.planCode || undefined,
        },
      });
      router.replace("/app");
      router.refresh();
    } catch (error) {
      setServerError(messageFor(error));
    } finally {
      setLoading(false);
    }
  }

  const selectedPlan = plans.find((plan) => plan.code === form.planCode);

  return (
    <>
      <h1 className="auth-title">Set up your restaurant in a few minutes.</h1>
      <p className="auth-sub">
        This creates your restaurant, main outlet, default tax settings and kitchen station, then opens the staff app signed in as owner.
      </p>

      <form className="form-stack" onSubmit={onSubmit} noValidate>
        {serverError ? <Notice kind="error">{serverError}</Notice> : null}

        <label className="field">
          <span className="field-label">Restaurant name</span>
          <div className="input-wrap">
            <span className="input-icon">
              <Icon name="building" size={18} />
            </span>
            <input
              className="input"
              name="restaurantName"
              placeholder="e.g. Spice Route Kitchen"
              autoComplete="organization"
              value={form.restaurantName}
              onChange={(event) => set("restaurantName", event.target.value)}
              aria-invalid={errors.restaurantName ? "true" : undefined}
            />
          </div>
          {errors.restaurantName ? <span className="field-error">{errors.restaurantName}</span> : null}
        </label>

        <div className="form-row">
          <label className="field">
            <span className="field-label">Owner name</span>
            <div className="input-wrap">
              <span className="input-icon">
                <Icon name="users" size={18} />
              </span>
              <input
                className="input"
                name="ownerName"
                placeholder="Full name"
                autoComplete="name"
                value={form.ownerName}
                onChange={(event) => set("ownerName", event.target.value)}
                aria-invalid={errors.ownerName ? "true" : undefined}
              />
            </div>
            {errors.ownerName ? <span className="field-error">{errors.ownerName}</span> : null}
          </label>
          <label className="field">
            <span className="field-label">Mobile number</span>
            <div className="input-wrap">
              <span className="input-icon">
                <Icon name="bell" size={18} />
              </span>
              <input
                className="input"
                name="phone"
                inputMode="numeric"
                placeholder="10-digit number"
                autoComplete="tel"
                value={form.phone}
                onChange={(event) => set("phone", event.target.value.replace(/[^\d]/g, "").slice(0, 10))}
                aria-invalid={errors.phone ? "true" : undefined}
              />
            </div>
            {errors.phone ? <span className="field-error">{errors.phone}</span> : null}
          </label>
        </div>

        <label className="field">
          <span className="field-label">Email (optional)</span>
          <div className="input-wrap">
            <span className="input-icon">
              <Icon name="mail" size={18} />
            </span>
            <input
              className="input"
              name="email"
              type="email"
              placeholder="owner@restaurant.in"
              autoComplete="email"
              value={form.email}
              onChange={(event) => set("email", event.target.value)}
              aria-invalid={errors.email ? "true" : undefined}
            />
          </div>
          {errors.email ? <span className="field-error">{errors.email}</span> : null}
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
              placeholder="At least 8 characters"
              autoComplete="new-password"
              value={form.password}
              onChange={(event) => set("password", event.target.value)}
              aria-invalid={errors.password ? "true" : undefined}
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
            <span className="field-error">{errors.password}</span>
          ) : (
            <span className="field-hint">You will use this password to sign in to the staff app.</span>
          )}
        </label>

        <div className="form-row">
          <label className="field">
            <span className="field-label">City</span>
            <div className="input-wrap">
              <span className="input-icon">
                <Icon name="building" size={18} />
              </span>
              <input className="input" name="city" placeholder="Bengaluru" value={form.city} onChange={(event) => set("city", event.target.value)} />
            </div>
          </label>
          <label className="field">
            <span className="field-label">State</span>
            <div className="input-wrap">
              <span className="input-icon">
                <Icon name="layers" size={18} />
              </span>
              <select className="input select" name="stateCode" value={form.stateCode} onChange={(event) => set("stateCode", event.target.value)} style={{ paddingLeft: 42 }}>
                {STATE_CODES.map(([code, name]) => (
                  <option key={code} value={code}>
                    {name} ({code})
                  </option>
                ))}
              </select>
            </div>
          </label>
        </div>

        <div className="form-row">
          <label className="field">
            <span className="field-label">GSTIN (optional)</span>
            <div className="input-wrap">
              <span className="input-icon">
                <Icon name="receipt" size={18} />
              </span>
              <input
                className="input"
                name="gstin"
                placeholder="15-character GSTIN"
                value={form.gstin}
                onChange={(event) => set("gstin", event.target.value.toUpperCase().slice(0, 15))}
                aria-invalid={errors.gstin ? "true" : undefined}
              />
            </div>
            {errors.gstin ? <span className="field-error">{errors.gstin}</span> : null}
          </label>
          <label className="field">
            <span className="field-label">PIN code</span>
            <div className="input-wrap">
              <span className="input-icon">
                <Icon name="search" size={18} />
              </span>
              <input
                className="input"
                name="pincode"
                inputMode="numeric"
                placeholder="560001"
                value={form.pincode}
                onChange={(event) => set("pincode", event.target.value.replace(/[^\d]/g, "").slice(0, 6))}
                aria-invalid={errors.pincode ? "true" : undefined}
              />
            </div>
            {errors.pincode ? <span className="field-error">{errors.pincode}</span> : null}
          </label>
        </div>

        <label className="field">
          <span className="field-label">Address (optional)</span>
          <textarea
            className="textarea"
            name="address"
            placeholder="Street, area"
            value={form.address}
            onChange={(event) => set("address", event.target.value)}
          />
        </label>

        {plans.length > 0 ? (
          <label className="field">
            <span className="field-label">Plan</span>
            <div className="input-wrap">
              <span className="input-icon">
                <Icon name="card" size={18} />
              </span>
              <select
                className="input select"
                name="planCode"
                value={form.planCode}
                onChange={(event) => set("planCode", event.target.value)}
                style={{ paddingLeft: 42 }}
              >
                {plans.map((plan) => (
                  <option key={plan.code} value={plan.code}>
                    {plan.name} — {formatPaise(plan.pricePaise)}/month
                  </option>
                ))}
              </select>
            </div>
            {selectedPlan ? (
              <span className="signup-plan-note" style={{ marginTop: 6 }}>
                <span>
                  <strong>{selectedPlan.name}</strong> · {formatPaise(selectedPlan.pricePaise)}/month
                </span>
                <span>Trial before billing</span>
              </span>
            ) : null}
          </label>
        ) : null}

        <Button type="submit" size="lg" className="btn-block" loading={loading}>
          {loading ? "Creating your restaurant…" : "Create restaurant"}
        </Button>
      </form>

      <p className="auth-foot">
        Already running Restro OS? <Link href="/login">Sign in</Link>
      </p>

      <div className="auth-trust">
        <span>
          <Icon name="shield" size={14} /> Server-side validation
        </span>
        <span>
          <Icon name="receipt" size={14} /> GST settings created for you
        </span>
        <span>
          <Icon name="clock" size={14} /> Ready in one step
        </span>
      </div>
    </>
  );
}
