import type { Metadata } from "next";
import { AuthShell } from "@/components/auth/auth-shell";
import { SignupForm } from "@/components/auth/signup-form";
import { getDb } from "@/lib/db";
import { listPublicPlans, type PublicPlan } from "@/server/services/plans";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Create your restaurant — Restro OS",
  description: "Set up your restaurant on Restro OS and open the staff workspace.",
};

export default function SignupPage() {
  let plans: PublicPlan[] = [];
  try {
    plans = listPublicPlans(getDb());
  } catch {
    plans = [];
  }
  return (
    <AuthShell
      surface="app"
      eyebrow="Create account"
      topNote="Free trial"
      wide
      quote={
        <>
          Set the table. We handle the <em>rest</em>.
        </>
      }
      ticketTitle="New restaurant"
      ticketRows={[
        ["Outlet", "Main outlet"],
        ["Station", "Kitchen"],
        ["Settings", "GST defaults"],
      ]}
      ticketFoot="Owner account with full access"
    >
      <SignupForm plans={plans} />
    </AuthShell>
  );
}
