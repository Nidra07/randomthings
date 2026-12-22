import { getDb } from "@/lib/db";
import { listPublicPlans, type PublicPlan } from "@/server/services/plans";
import { MarketingHome } from "@/components/marketing/marketing-home";

export const dynamic = "force-dynamic";

export default function HomePage() {
  let plans: PublicPlan[] = [];
  try {
    plans = listPublicPlans(getDb());
  } catch {
    plans = [];
  }
  return <MarketingHome plans={plans} />;
}
