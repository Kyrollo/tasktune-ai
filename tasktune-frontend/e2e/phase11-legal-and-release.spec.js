// Phase 11 — Real Local workerd E2E: Legal Pages (EN desktop + AR RTL mobile), Footer Links, Security Headers & Auth Boundaries
// Zero mocks, zero hard-coded drive paths. Screenshots saved to test-results/screenshots/phase11/.
import { test, expect } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { startRealWorkerdServer } from "./real-workerd-harness.mjs";

const SHOT_DIR = process.env.E2E_SHOT_DIR || path.join("test-results", "screenshots", "phase11");
mkdirSync(SHOT_DIR, { recursive: true });

let srv;

async function assertLegalPageChecks(page, { expectedDir, expectedHeading }) {
  await expect(page.locator("main#main-content")).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole("heading", { level: 1, name: expectedHeading })).toBeVisible();
  await expect(page.getByTestId("legal-draft-banner")).toBeVisible();

  const layout = await page.evaluate(() => {
    const doc = document.documentElement;
    const brokenImgs = Array.from(document.querySelectorAll("img"))
      .filter((img) => !img.complete || img.naturalWidth === 0).length;
    return {
      dir: doc.getAttribute("dir"),
      hasMain: Boolean(document.querySelector("main#main-content")),
      hasSkip: Boolean(document.querySelector('a[href="#main-content"]')),
      brokenImgs,
      scrollWidth: doc.scrollWidth,
      innerWidth: window.innerWidth,
      overflow: doc.scrollWidth > window.innerWidth + 1,
    };
  });

  expect(layout.dir).toBe(expectedDir);
  expect(layout.hasMain).toBe(true);
  expect(layout.hasSkip).toBe(true);
  expect(layout.brokenImgs).toBe(0);
  expect(layout.overflow, `Overflow: scrollWidth=${layout.scrollWidth} innerWidth=${layout.innerWidth}`).toBe(false);
}

test.describe("Phase 11 Real Workerd E2E (Legal Pages, Security Headers & Release Gates)", () => {
  test.describe.configure({ mode: "serial" });
  test.setTimeout(120_000);

  test.beforeAll(async () => {
    srv = await startRealWorkerdServer();
  });

  test.afterAll(async () => {
    if (srv) await srv.close();
  });

  test("1. Landing footer -> /terms, /privacy, /refund in EN desktop & AR RTL mobile + security headers + unauth denies", async ({ page }) => {
    const pageErrors = [];
    const server5xx = [];
    page.on("pageerror", (e) => pageErrors.push(String(e)));
    page.on("response", (r) => { if (r.status() >= 500) server5xx.push(`${r.status()} ${r.url()}`); });

    // Security response headers & fail-closed anonymous API boundaries on real local workerd
    const healthRes = await fetch(`${srv.url}/api/health`);
    expect(healthRes.status).toBe(200);
    expect(healthRes.headers.get("x-content-type-options")).toBe("nosniff");
    expect(healthRes.headers.get("x-frame-options")).toBe("DENY");
    expect(healthRes.headers.get("referrer-policy")).toBeTruthy();
    expect(healthRes.headers.get("content-security-policy")).toBeTruthy();

    expect((await fetch(`${srv.url}/api/projects`)).status).toBe(401);
    expect((await fetch(`${srv.url}/api/platform/monitoring`)).status).toBe(401);

    // EN Desktop (1280x800)
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${srv.url}/`, { waitUntil: "domcontentloaded" });
    await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
    await page.goto(`${srv.url}/`, { waitUntil: "domcontentloaded" });

    await expect(page.getByRole("link", { name: /Terms of Service/i })).toHaveAttribute("href", "/terms");
    await expect(page.getByRole("link", { name: /Privacy Policy/i })).toHaveAttribute("href", "/privacy");
    await expect(page.getByRole("link", { name: /Refund Policy/i })).toHaveAttribute("href", "/refund");

    await page.getByRole("link", { name: /Terms of Service/i }).click();
    await page.waitForURL(/\/terms$/);
    await assertLegalPageChecks(page, { expectedDir: "ltr", expectedHeading: /Terms of Service/i });
    await page.screenshot({ path: path.join(SHOT_DIR, "phase11-terms-en-desktop.png"), fullPage: false });

    await page.getByRole("link", { name: /Privacy Policy/i }).first().click();
    await page.waitForURL(/\/privacy$/);
    await assertLegalPageChecks(page, { expectedDir: "ltr", expectedHeading: /Privacy Policy/i });

    await page.getByRole("link", { name: /Refund Policy/i }).first().click();
    await page.waitForURL(/\/refund$/);
    await assertLegalPageChecks(page, { expectedDir: "ltr", expectedHeading: /Refund Policy/i });

    // AR RTL Mobile (390x844)
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: /التبديل إلى العربية/i }).click();
    await assertLegalPageChecks(page, { expectedDir: "rtl", expectedHeading: "سياسة الاسترداد" });
    await page.screenshot({ path: path.join(SHOT_DIR, "phase11-refund-ar-mobile.png"), fullPage: false });

    await page.getByRole("link", { name: "سياسة الخصوصية" }).first().click();
    await page.waitForURL(/\/privacy$/);
    await assertLegalPageChecks(page, { expectedDir: "rtl", expectedHeading: "سياسة الخصوصية" });
    await page.screenshot({ path: path.join(SHOT_DIR, "phase11-privacy-ar-mobile.png"), fullPage: false });

    await page.getByRole("link", { name: "شروط الاستخدام" }).first().click();
    await page.waitForURL(/\/terms$/);
    await assertLegalPageChecks(page, { expectedDir: "rtl", expectedHeading: "شروط الاستخدام" });

    expect(pageErrors).toEqual([]);
    expect(server5xx).toEqual([]);
  });
});
