import { test, expect } from "@playwright/test";

test.describe("PWA and offline behaviour", () => {
  test("manifest and service worker assets are served correctly", async ({ request }) => {
    const sw = await request.get("/sw.js");
    expect(sw.status()).toBe(200);
    expect(sw.headers()["cache-control"]).toContain("no-cache");
    const manifest = await request.get("/manifest.webmanifest");
    expect(manifest.status()).toBe(200);
    const body = await manifest.json();
    const sizes = (body.icons as { sizes: string; src: string }[]).map((icon) => icon.sizes);
    expect(sizes).toEqual(expect.arrayContaining(["192x192", "512x512"]));
    for (const icon of body.icons as { src: string }[]) {
      const res = await request.get(icon.src);
      expect(res.status(), icon.src).toBe(200);
    }
  });

  test("service worker registers and serves the offline page when the network drops", async ({ page, context }) => {
    await page.goto("/");
    const ready = await page.evaluate(async () => {
      if (!("serviceWorker" in navigator)) return false;
      const reg = await navigator.serviceWorker.ready;
      return Boolean(reg.active);
    });
    expect(ready).toBe(true);
    await page.reload();
    await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller)), { timeout: 10_000 }).toBe(true);

    await context.setOffline(true);
    await page.goto("/app");
    await expect(page.getByRole("heading", { name: /offline/i })).toBeVisible();
    await expect(page.getByText(/stay saved and sync/i)).toBeVisible();
    await context.setOffline(false);
  });
});
