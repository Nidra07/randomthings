import AxeBuilder from "@axe-core/playwright";
import { test, expect } from "@playwright/test";
import { collectErrors, expectNoOverflow, login } from "./helpers";

async function expectAccessible(page: import("@playwright/test").Page, label: string) {
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  const blocking = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical" || v.id === "color-contrast");
  const summary = blocking.map((v) => ({
    id: v.id,
    impact: v.impact,
    help: v.help,
    nodes: v.nodes.slice(0, 4).map((n) => n.target.join(" ")),
  }));
  expect(summary, `${label} accessibility violations`).toEqual([]);
}

test.describe("accessibility and performance", () => {
  test("public pages pass WCAG A/AA checks", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    for (const route of ["/", "/login", "/signup", "/platform/login"]) {
      await page.goto(route);
      await expectAccessible(page, route);
    }
  });

  test("workspace pages pass WCAG A/AA checks", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await login(page, "owner@spiceroute.test");
    for (const route of ["/app", "/app/orders", "/app/kitchen", "/app/menu", "/app/team", "/app/settings"]) {
      await page.goto(route);
      await expectAccessible(page, route);
    }
  });

  test("marketing landing page meets local performance budgets", async ({ page }) => {
    const errors = collectErrors(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/", { waitUntil: "load" });
    const metrics = await page.evaluate(
      () =>
        new Promise<{ dcl: number; load: number; lcp: number }>((resolve) => {
          const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming;
          let lcp = 0;
          try {
            new PerformanceObserver((list) => {
              const entries = list.getEntries();
              lcp = entries[entries.length - 1]?.startTime ?? 0;
            }).observe({ type: "largest-contentful-paint", buffered: true });
          } catch {
            lcp = 0;
          }
          setTimeout(() => resolve({ dcl: nav.domContentLoadedEventEnd - nav.startTime, load: nav.loadEventEnd - nav.startTime, lcp }), 500);
        })
    );
    expect(metrics.dcl, "DOMContentLoaded ms").toBeLessThan(5000);
    expect(metrics.load, "load ms").toBeLessThan(8000);
    expect(metrics.lcp, "LCP ms").toBeLessThan(4000);
    await expectNoOverflow(page, "/@1280");
    expect(errors).toEqual([]);
  });
});
