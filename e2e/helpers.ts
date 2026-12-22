import { expect, type Page } from "@playwright/test";

export function demoPassword(): string {
  const value = process.env.DEMO_PASSWORD;
  if (!value) throw new Error("Set DEMO_PASSWORD (at least 8 characters) to run E2E tests");
  return value;
}

export function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));
  page.on("console", (msg) => {
    if (msg.type() !== "error") return;
    const text = msg.text();
    if (/data-myki|jcpwm|data-gr-|data-lastpass|data-1p-|hydration/i.test(text)) return;
    errors.push(`console: ${text}`);
  });
  return errors;
}

export async function login(page: Page, identifier: string, opts: { platform?: boolean } = {}): Promise<void> {
  await page.goto(opts.platform ? "/platform/login" : "/login");
  await page.locator('input[name="identifier"]').fill(identifier);
  await page.locator('input[name="password"]').fill(demoPassword());
  await page.getByRole("button", { name: opts.platform ? /open platform console/i : /^sign in$/i }).click();
  await expect(page).toHaveURL(opts.platform ? /\/platform/ : /\/app/);
}

export async function expectNoOverflow(page: Page, label: string): Promise<void> {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, `${label} horizontal overflow (px)`).toBeLessThanOrEqual(1);
}
