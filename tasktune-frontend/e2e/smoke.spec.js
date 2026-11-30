import process from 'node:process';
import { test, expect } from '@playwright/test';

test.describe('TaskTune AI — Production Smoke E2E', () => {
  test('renders login / onboarding entry cleanly without console errors', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto('/');
    await expect(page).toHaveTitle(/TaskTune/i);
    await expect(page.locator('body')).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('health endpoint is reachable when API_BASE_URL is configured', async ({ request }) => {
    const apiBase = process.env.E2E_API_URL;
    test.skip(!apiBase, 'Set E2E_API_URL to verify live API healthcheck.');

    const live = await request.get(`${apiBase}/api/health/live`);
    expect(live.status()).toBe(200);
  });
});
