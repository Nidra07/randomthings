import { notFound } from "next/navigation";
import { RouteAlias } from "@/components/route-alias";

type Target = { to: string; label: string };

const TOP_LEVEL: Record<string, Target> = {
  ai: { to: "/app/orders", label: "AI tools" },
  approvals: { to: "/app/orders", label: "Approvals" },
  audit: { to: "/platform/activity", label: "Audit timeline" },
  backups: { to: "/platform", label: "Backups" },
  batches: { to: "/app/stock", label: "Batches" },
  bills: { to: "/app/orders", label: "Bills" },
  campaign: { to: "/app/guests", label: "Campaigns" },
  campaigns: { to: "/app/guests", label: "Campaigns" },
  "cash-sessions": { to: "/app/orders", label: "Cash sessions" },
  combos: { to: "/app/menu", label: "Combos" },
  coupons: { to: "/app/menu", label: "Coupons" },
  "credit-notes": { to: "/app/orders", label: "Credit notes" },
  customers: { to: "/app/guests", label: "Customers" },
  directory: { to: "/", label: "Directory" },
  expenses: { to: "/platform/expenses", label: "Expenses" },
  feedback: { to: "/app/guests", label: "Feedback" },
  ingredients: { to: "/app/stock", label: "Ingredients" },
  invitations: { to: "/app/team", label: "Invitations" },
  leads: { to: "/app/guests", label: "Leads" },
  loyalty: { to: "/app/guests", label: "Loyalty" },
  menu: { to: "/app/menu", label: "Menu" },
  notes: { to: "/app/orders", label: "Notes" },
  notifications: { to: "/app", label: "Notifications" },
  outlets: { to: "/app/settings", label: "Outlets" },
  payments: { to: "/app/orders", label: "Payments" },
  purchases: { to: "/app/stock", label: "Purchases" },
  recipes: { to: "/app/menu", label: "Recipes" },
  reports: { to: "/app", label: "Reports" },
  reservations: { to: "/app/tables", label: "Reservations" },
  settings: { to: "/app/settings", label: "Settings" },
  slots: { to: "/app/tables", label: "Slots" },
  staff: { to: "/app/team", label: "Staff" },
  sync: { to: "/app", label: "Offline sync" },
  upload: { to: "/app/menu", label: "Uploads" },
  vendors: { to: "/app/stock", label: "Vendors" },
  verifications: { to: "/platform", label: "Verifications" },
  wastages: { to: "/app/stock", label: "Wastages" },
};

const AUTH_TARGETS: Record<string, Target> = {
  login: { to: "/login", label: "Sign in" },
  signup: { to: "/signup", label: "Create account" },
  logout: { to: "/login", label: "Sign out" },
  me: { to: "/app", label: "Account" },
  pin: { to: "/app/settings", label: "Manager PIN" },
  sessions: { to: "/app/settings", label: "Sessions" },
  "change-password": { to: "/app/settings", label: "Password" },
  "switch-outlet": { to: "/app", label: "Outlet switcher" },
  "switch-restaurant": { to: "/app", label: "Workspace switcher" },
  "otp/request": { to: "/login", label: "Phone sign in" },
  "otp/verify": { to: "/login", label: "Phone sign in" },
  "2fa/setup": { to: "/app/settings", label: "Two-factor setup" },
  "2fa/enable": { to: "/app/settings", label: "Two-factor setup" },
  "2fa/disable": { to: "/app/settings", label: "Two-factor setup" },
};

function resolveTarget(rest: string[]): Target | null {
  if (!rest.length) return null;
  if (rest[0] === "auth") {
    const key = rest.slice(1).join("/");
    if (!rest[1] || rest[1] === "2fa" || rest[1] === "otp") return AUTH_TARGETS[key] ?? null;
    return AUTH_TARGETS[rest[1]] ?? null;
  }
  if (rest[0] === "public") return { to: "/", label: "Public pages" };
  if (rest[0] === "platform" && rest[1]) return { to: "/platform", label: "Platform console" };
  return TOP_LEVEL[rest[0]] ?? null;
}

export default async function ShortcutPage({ params }: { params: Promise<{ rest: string[] }> }) {
  const { rest } = await params;
  const target = resolveTarget(rest ?? []);
  if (!target) notFound();
  return <RouteAlias to={target.to} label={target.label} />;
}
