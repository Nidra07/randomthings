import type { Metadata } from "next";
import { AuthShell } from "@/components/auth/auth-shell";
import { LoginForm } from "@/components/auth/login-form";

export const metadata: Metadata = {
  title: "Staff login — Restro OS",
  description: "Sign in to the Restro OS staff workspace for floor, kitchen and billing.",
};

export default function LoginPage() {
  return (
    <AuthShell
      surface="app"
      eyebrow="Staff sign in"
      topNote="Staff app"
      quote={
        <>
          Run the <em>8pm rush</em> without losing the pass.
        </>
      }
      ticketTitle="KOT #1042 · Table 5"
      ticketRows={[
        ["Butter Chicken × 1", "₹420"],
        ["Garlic Naan × 2", "₹150"],
        ["Sweet Lassi × 1", "₹90"],
      ]}
      ticketFoot="Fired to Kitchen · Station A"
    >
      <LoginForm surface="app" />
    </AuthShell>
  );
}
