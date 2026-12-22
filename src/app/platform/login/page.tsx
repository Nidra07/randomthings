import type { Metadata } from "next";
import { AuthShell } from "@/components/auth/auth-shell";
import { LoginForm } from "@/components/auth/login-form";

export const metadata: Metadata = {
  title: "Platform console sign in — Restro OS",
  description: "Platform admin access to tenants, MRR, GMV and plan mix.",
};

export default function PlatformLoginPage() {
  return (
    <AuthShell
      surface="platform"
      eyebrow="Platform access"
      topNote="Platform console"
      quote={
        <>
          Every tenant, <em>one console</em>.
        </>
      }
      ticketTitle="Platform overview"
      ticketRows={[
        ["Tenants", "2"],
        ["MRR", "₹799"],
        ["Plan mix", "Growth · Starter"],
      ]}
      ticketFoot="Restricted to platform admins"
    >
      <LoginForm surface="platform" />
    </AuthShell>
  );
}
