"use client";

import Link from "next/link";
import { Icon } from "@/components/icons";
import { buttonClass, formatPaise } from "@/components/ui";

export type PlanCard = {
  code: string;
  name: string;
  pricePaise: number;
  features: string[];
};

const TAGLINES: Record<string, string> = {
  starter: "For a single counter finding its feet",
  growth: "For busy dining rooms and takeaways",
  pro: "For groups running delivery and more outlets",
};

export function PricingGrid({ plans }: { plans: PlanCard[] }) {
  if (plans.length === 0) {
    return (
      <div className="notice notice-info" role="status">
        <div className="notice-text">Plan pricing is being refreshed. Create an account to see current plans.</div>
      </div>
    );
  }
  return (
    <div className="pricing-grid">
      {plans.map((plan) => {
        const featured = plan.code === "growth";
        return (
          <article key={plan.code} className={`price-card${featured ? " featured" : ""}`}>
            <div className="price-top">
              <div>
                <h3>{plan.name}</h3>
                <p className="price-for">{TAGLINES[plan.code] ?? "Everything your service day needs"}</p>
              </div>
              {featured ? <span className="price-ribbon">Most popular</span> : null}
            </div>
            <div className="price-amount">
              <strong>{formatPaise(plan.pricePaise)}</strong>
              <span>/month</span>
            </div>
            <ul className="price-features">
              {plan.features.map((feature) => (
                <li key={feature}>
                  <Icon name="check" size={16} />
                  <span>{feature}</span>
                </li>
              ))}
            </ul>
            <Link
              href={`/signup?plan=${encodeURIComponent(plan.code)}`}
              className={buttonClass(featured ? "primary" : "outline", "lg", "btn-block")}
            >
              Start on {plan.name}
            </Link>
          </article>
        );
      })}
    </div>
  );
}
