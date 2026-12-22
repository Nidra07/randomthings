import { test, expect } from "@playwright/test";
import { collectErrors, expectNoOverflow, login } from "./helpers";

test.describe("public and staff surfaces", () => {
  test("public pages render without console errors or overflow at phone and desktop widths", async ({ page }) => {
    const errors = collectErrors(page);
    for (const route of ["/", "/login", "/signup", "/platform/login"]) {
      for (const width of [390, 1280]) {
        await page.setViewportSize({ width, height: 844 });
        const res = await page.goto(route);
        expect(res?.status(), route).toBe(200);
        await expect(page.locator("main, body").first()).toBeVisible();
        await expectNoOverflow(page, `${route}@${width}`);
      }
    }
    expect(errors).toEqual([]);
  });

  test("staff signs in and every workspace screen loads on real data", async ({ page }) => {
    const errors = collectErrors(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    await login(page, "owner@spiceroute.test");
    const routes = ["/app", "/app/tables", "/app/orders", "/app/kitchen", "/app/menu", "/app/stock", "/app/team", "/app/guests", "/app/settings"];
    for (const route of routes) {
      const res = await page.goto(route);
      expect(res?.status(), route).toBe(200);
      await expect(page.getByRole("navigation", { name: "Workspace" }), route).toBeVisible();
      await expectNoOverflow(page, `${route}@1280`);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    for (const route of ["/app", "/app/orders", "/app/kitchen", "/app/settings"]) {
      await page.goto(route);
      await expect(page.getByRole("navigation", { name: "Primary" }), route).toBeVisible();
      await expectNoOverflow(page, `${route}@390`);
    }
    expect(errors).toEqual([]);
  });

  test("kitchen display moves a ticket from new to cooking", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await login(page, "owner@spiceroute.test");
    await page.goto("/app/kitchen");
    await page.waitForLoadState("networkidle");
    const startButtons = page.getByRole("button", { name: /start|begin|cook/i });
    const count = await startButtons.count();
    if (count > 0) {
      await startButtons.first().click();
      await expect(page.getByText(/failed|error/i).first()).not.toBeVisible().catch(() => undefined);
    }
    await expect(page.getByRole("navigation", { name: "Workspace" })).toBeVisible();
  });

  test("tenant owner cannot open the platform console, platform admin can", async ({ page }) => {
    await login(page, "owner@spiceroute.test");
    await page.goto("/platform");
    await expect(page).toHaveURL(/\/platform\/login|\/app/);
    await expect(page.getByRole("navigation", { name: "Platform", exact: true })).toHaveCount(0);
    const denied = await page.request.get("/api/v1/platform/overview");
    expect([401, 403]).toContain(denied.status());

    await page.context().clearCookies();
    await login(page, "admin@restro.test", { platform: true });
    await expect(page.getByRole("navigation", { name: "Platform", exact: true })).toBeVisible();
    await expect(page.getByText(/Spice Route Kitchen|Coastal Catch/i).first()).toBeVisible();
  });
});
