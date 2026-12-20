import process from 'node:process';
import crypto from 'node:crypto';
import { Buffer } from 'node:buffer';
import { test, expect } from '@playwright/test';

function generateTotp(base32Secret, timeStepSeconds = 30) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const clean = base32Secret.replace(/=+$/g, '').toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = '';
  for (const ch of clean) {
    const val = alphabet.indexOf(ch);
    if (val >= 0) bits += val.toString(2).padStart(5, '0');
  }
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    bytes.push(parseInt(bits.slice(i, i + 8), 2));
  }
  const key = Buffer.from(bytes);
  const counter = Math.floor(Date.now() / 1000 / timeStepSeconds);
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const hmac = crypto.createHmac('sha1', key).update(msg).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(code % 1_000_000).padStart(6, '0');
}

test.describe('Phase 5 — Frontend Security (CSP, HttpOnly Refresh Cookie, In-Memory JWT, CSRF & XSS)', () => {
  test('enforces strict SPA security headers and blocks injected inline scripts via CSP', async ({ page }) => {
    const cspViolations = [];
    await page.exposeFunction('__recordCspViolation', (directive) => cspViolations.push(directive));
    await page.addInitScript(() => {
      document.addEventListener('securitypolicyviolation', (e) => {
        window.__recordCspViolation(e.violatedDirective || e.effectiveDirective);
      });
    });

    const response = await page.goto('/login');
    expect(response).not.toBeNull();
    const headers = response.headers();

    // FE-7: Verify strict security headers on SPA response
    expect(headers['x-content-type-options']).toBe('nosniff');
    expect(headers['x-frame-options']).toBe('DENY');
    expect(headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
    expect(headers['content-security-policy']).toContain("script-src 'self'");
    expect(headers['content-security-policy']).not.toContain("script-src 'self' 'unsafe-inline'");

    // Zero CSP violations during legitimate SPA boot & theme-init.js execution
    await expect(page.locator('input[type="email"]')).toBeVisible();
    expect(cspViolations).toEqual([]);
    const dataTheme = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));
    expect(dataTheme).toBeTruthy();

    // FE-6: Deliberate inline <script> injection MUST be blocked by browser CSP
    const executed = await page.evaluate(() => {
      const s = document.createElement('script');
      s.textContent = 'window.__inlineXssExecuted = true;';
      document.body.appendChild(s);
      return Boolean(window.__inlineXssExecuted);
    });
    expect(executed).toBe(false);
    await expect.poll(() => cspViolations.length, { timeout: 3000 }).toBeGreaterThan(0);
  });

  test('stores refresh token strictly in HttpOnly cookie, keeps JWT out of Web Storage, survives reload, enforces CSRF & escapes XSS', async ({ page, request }) => {
    const apiBase = process.env.E2E_API_URL;
    test.skip(!apiBase, 'Set E2E_API_URL to run full browser cookie/CSRF E2E.');

    const suffix = crypto.randomBytes(4).toString('hex');
    const email = `sec-${suffix}@e2e-sec.test`;
    const password = `Str0ng!Sec#${suffix}`;

    // 1. Seed workspace + MFA via API so privileged CEO login completes cleanly in browser UI
    const onboard = await request.post(`${apiBase}/api/onboarding/workspaces`, {
      data: {
        companyName: `Sec E2E ${suffix}`,
        departmentName: 'Security',
        firstName: 'Nadia',
        lastName: 'Shield',
        email,
        password,
        planCode: 'starter',
        billingInterval: 'monthly',
      },
    });
    expect(onboard.status()).toBe(201);
    const onboardJson = await onboard.json();
    const initialToken = onboardJson.session?.accessToken || onboardJson.accessToken;

    const mfaSetup = await request.post(`${apiBase}/api/auth/mfa/setup`, {
      headers: { Authorization: `Bearer ${initialToken}` },
    });
    expect(mfaSetup.status()).toBe(200);
    const { manualKey } = await mfaSetup.json();
    const mfaEnable = await request.post(`${apiBase}/api/auth/mfa/enable`, {
      headers: { Authorization: `Bearer ${initialToken}` },
      data: { code: generateTotp(manualKey) },
    });
    expect(mfaEnable.status()).toBe(200);

    const netFailures = [];
    page.on('console', (m) => netFailures.push(`CONSOLE[${m.type()}]: ${m.text()}`));
    page.on('requestfailed', (req) => netFailures.push(`FAIL ${req.method()} ${req.url()} -> ${req.failure()?.errorText}`));
    page.on('response', async (res) => {
      if (res.url().includes('/api/')) {
        netFailures.push(`RESP ${res.status()} ${res.url()}`);
      }
    });

    // 2. Real browser login flow (with TOTP prompt)
    await page.goto('/login');
    await page.locator('input[type="email"]').fill(email);
    await page.locator('input[type="password"]').fill(password);
    await page.locator('button[type="submit"]').click();

    const totpInput = page.locator('#login-totp');
    try {
      await expect(totpInput).toBeVisible({ timeout: 4000 });
    } catch (e) {
      throw new Error(`TOTP input not visible! Events: ${netFailures.join(' || ')}`, { cause: e });
    }
    await totpInput.fill(generateTotp(manualKey));
    await page.locator('button[type="submit"]').click();

    await page.waitForURL((url) => !url.pathname.includes('/login'), { timeout: 10000 });

    // 3. FE-1 / FE-2: Verify zero tokens in localStorage/sessionStorage & HttpOnly cookie invisible to document.cookie
    const storageCheck = await page.evaluate(() => ({
      locAccess: localStorage.getItem('accessToken'),
      locRefresh: localStorage.getItem('refreshToken'),
      sessAccess: sessionStorage.getItem('accessToken'),
      sessRefresh: sessionStorage.getItem('refreshToken'),
      docCookie: document.cookie,
      sessionHint: localStorage.getItem('tt_session_active') || sessionStorage.getItem('tt_session_active'),
    }));
    expect(storageCheck.locAccess).toBeNull();
    expect(storageCheck.locRefresh).toBeNull();
    expect(storageCheck.sessAccess).toBeNull();
    expect(storageCheck.sessRefresh).toBeNull();
    expect(storageCheck.docCookie).not.toContain('tt_refresh');
    expect(storageCheck.sessionHint).toBe('1');

    // Verify browser cookie jar actually holds HttpOnly tt_refresh cookie
    const cookies = await page.context().cookies();
    const refreshCookie = cookies.find((c) => c.name === 'tt_refresh');
    expect(refreshCookie).toBeDefined();
    expect(refreshCookie.httpOnly).toBe(true);
    expect(refreshCookie.sameSite).toBe('Strict');

    // 4. FE-3: Attempt cookie refresh without X-TaskTune-CSRF header -> 403 Forbidden
    const csrfBlocked = await page.request.post(`${apiBase}/api/auth/refresh-token`, {
      headers: { Cookie: `tt_refresh=${refreshCookie.value}` },
      data: {},
    });
    expect(csrfBlocked.status()).toBe(403);

    // 5. FE-5: Reload page -> in-memory token wiped -> silent HttpOnly cookie refresh restores authenticated session!
    await page.reload();
    await page.waitForLoadState('networkidle');
    expect(page.url()).not.toContain('/login');

    // 6. FE-8: Create project with XSS payload and verify React escapes it with zero execution
    const xssLogin = await request.post(`${apiBase}/api/auth/login`, {
      data: { email, password, totpCode: generateTotp(manualKey) },
    });
    const xssJwt = (await xssLogin.json()).accessToken;
    const payloadSub = Number(JSON.parse(Buffer.from(xssJwt.split('.')[1], 'base64url').toString('utf8')).sub);
    const xssProj = await request.post(`${apiBase}/api/projects`, {
      headers: { Authorization: `Bearer ${xssJwt}` },
      data: {
        projectName: `<img src=x onerror="window.__domXss=1"><script>window.__domXss=1</script> ${suffix}`,
        description: 'XSS escape test',
        managerId: payloadSub,
        startDate: '2026-12-01',
        endDate: '2026-12-31',
      },
    });
    expect([200, 201]).toContain(xssProj.status());

    await page.goto('/projects');
    await page.waitForLoadState('networkidle');
    const domXss = await page.evaluate(() => window.__domXss);
    expect(domXss).toBeUndefined();
  });
});
