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

test.describe('TaskTune AI — Commercial Journeys E2E', () => {
  test('anonymous visitor navigates landing -> login -> onboarding -> forgot-password cleanly on desktop & mobile', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');
    await expect(page).toHaveTitle(/TaskTune/i);
    await expect(page.locator('a[href="/login"]').first()).toBeVisible();
    await expect(page.locator('a[href="/onboarding"]').first()).toBeVisible();

    await page.goto('/login');
    await expect(page.locator('input[type="email"]')).toBeVisible();
    await expect(page.locator('input[type="password"]')).toBeVisible();

    await page.goto('/forgot-password');
    await expect(page.locator('input[type="email"]')).toBeVisible();

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/onboarding');
    await expect(page.locator('input[placeholder="Acme Robotics Inc."]')).toBeVisible();
    await expect(page.locator('input[placeholder="Engineering & Product"]')).toBeVisible();

    expect(errors).toEqual([]);
  });

  test('authenticated multi-tenant, MFA step-up, work management, HR/payroll & billing lifecycle', async ({ page, request }) => {
    const apiBase = process.env.E2E_API_URL;
    test.skip(!apiBase, 'Set E2E_API_URL to run full authenticated API + browser journeys.');

    const suffix = crypto.randomBytes(4).toString('hex');
    const emailA = `ceo-a-${suffix}@e2e-alpha.test`;
    const emailB = `ceo-b-${suffix}@e2e-beta.test`;
    const password = `Str0ng!E2E#${suffix}`;

    // 1. Health live & ready
    const live = await request.get(`${apiBase}/api/health/live`);
    expect(live.status()).toBe(200);
    const ready = await request.get(`${apiBase}/api/health/ready`);
    expect([200, 503]).toContain(ready.status());

    // 2. Onboard Tenant A & Tenant B via real API
    const onboardA = await request.post(`${apiBase}/api/onboarding/workspaces`, {
      data: {
        companyName: `Alpha E2E ${suffix}`,
        departmentName: 'Engineering',
        firstName: 'Layla',
        lastName: 'Alpha',
        email: emailA,
        password,
        planCode: 'starter',
        billingInterval: 'monthly',
      },
    });
    expect(onboardA.status()).toBe(201);
    const bodyA = await onboardA.json();
    const tokenA = bodyA.session?.token || bodyA.session?.accessToken || bodyA.accessToken || bodyA.token;
    expect(tokenA).toBeTruthy();

    const onboardB = await request.post(`${apiBase}/api/onboarding/workspaces`, {
      data: {
        companyName: `Beta E2E ${suffix}`,
        departmentName: 'Operations',
        firstName: 'Omar',
        lastName: 'Beta',
        email: emailB,
        password,
        planCode: 'starter',
        billingInterval: 'monthly',
      },
    });
    expect(onboardB.status()).toBe(201);
    const bodyB = await onboardB.json();
    const tokenB = bodyB.session?.token || bodyB.session?.accessToken || bodyB.accessToken || bodyB.token;
    expect(tokenB).toBeTruthy();

    // 3. Privileged MFA step-up enforcement: pre-MFA token is blocked from privileged /api/projects
    const preMfaProjects = await request.get(`${apiBase}/api/projects`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    expect(preMfaProjects.status()).toBe(403);
    const preMfaJson = await preMfaProjects.json();
    expect(preMfaJson.code).toBe('mfa_setup_required');

    // 4. Enroll MFA for Tenant A & Tenant B, then re-login with TOTP
    const enrollAndLogin = async (token, email) => {
      const setup = await request.post(`${apiBase}/api/auth/mfa/setup`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(setup.status()).toBe(200);
      const { manualKey } = await setup.json();
      expect(manualKey).toBeTruthy();

      const code1 = generateTotp(manualKey);
      const enable = await request.post(`${apiBase}/api/auth/mfa/enable`, {
        headers: { Authorization: `Bearer ${token}` },
        data: { code: code1 },
      });
      expect(enable.status()).toBe(200);
      const enableJson = await enable.json();
      expect(enableJson.enabled).toBe(true);
      expect(Array.isArray(enableJson.recoveryCodes)).toBe(true);

      const code2 = generateTotp(manualKey);
      const login = await request.post(`${apiBase}/api/auth/login`, {
        data: { email, password, totpCode: code2 },
      });
      expect(login.status()).toBe(200);
      const loginJson = await login.json();
      return loginJson.token || loginJson.accessToken || loginJson.session?.token;
    };

    const mfaTokenA = await enrollAndLogin(tokenA, emailA);
    const mfaTokenB = await enrollAndLogin(tokenB, emailB);

    const decodeSub = (jwt) => {
      const payload = JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString('utf8'));
      return Number(payload.sub);
    };
    const userAId = decodeSub(mfaTokenA);

    // 5. Create Project in Tenant A and verify Tenant B cannot access it
    const createProj = await request.post(`${apiBase}/api/projects`, {
      headers: { Authorization: `Bearer ${mfaTokenA}` },
      data: {
        projectName: `Alpha Roadmap ${suffix}`,
        description: 'E2E persisted project',
        managerId: userAId,
        startDate: '2026-12-01',
        endDate: '2026-12-31',
      },
    });
    expect([200, 201]).toContain(createProj.status());
    const projA = await createProj.json();
    const projAId = projA.projectId ?? projA.id;
    expect(projAId).toBeTruthy();

    const tenantBReadProjA = await request.get(`${apiBase}/api/projects/${projAId}`, {
      headers: { Authorization: `Bearer ${mfaTokenB}` },
    });
    expect([403, 404]).toContain(tenantBReadProjA.status());

    // Complete task lifecycle over real HTTP with disposable SQL persistence.
    const taskHeaders = { Authorization: `Bearer ${mfaTokenA}` };
    const taskCreate = await request.post(`${apiBase}/api/tasks`, {
      headers: taskHeaders,
      data: {
        projectId: projAId,
        taskName: `Lifecycle task ${suffix}`,
        description: 'Initial task description',
        priority: 1,
        assignedTo: userAId,
        startDate: '2026-12-01',
        dueDate: '2026-12-20',
        submitMethod: 'Form',
        definitionOfDone: 'Persist every lifecycle transition',
        subtasks: [],
      },
    });
    expect(taskCreate.status()).toBe(201);
    const taskA = await taskCreate.json();
    const taskAId = taskA.taskId;
    expect(taskAId).toBeTruthy();

    const taskCreateB = await request.post(`${apiBase}/api/tasks`, {
      headers: { Authorization: `Bearer ${mfaTokenB}` },
      data: {
        projectId: (await request.post(`${apiBase}/api/projects`, {
          headers: { Authorization: `Bearer ${mfaTokenB}` },
          data: {
            projectName: `Beta project ${suffix}`,
            managerId: decodeSub(mfaTokenB),
            startDate: '2026-12-01', endDate: '2026-12-31',
          },
        }).then(async (res) => (await res.json()).projectId)),
        taskName: `Beta dependency ${suffix}`, priority: 1,
        assignedTo: decodeSub(mfaTokenB), startDate: '2026-12-01', dueDate: '2026-12-20',
        submitMethod: 'Form', definitionOfDone: 'Tenant B task',
      },
    });
    expect(taskCreateB.status()).toBe(201);
    const taskB = await taskCreateB.json();

    const updateTask = await request.put(`${apiBase}/api/tasks/${taskAId}`, {
      headers: taskHeaders,
      data: {
        projectId: projAId, taskName: `Lifecycle task updated ${suffix}`,
        description: 'Updated task description', priority: 2, assignedTo: userAId,
        startDate: '2026-12-02', dueDate: '2026-12-21', submitMethod: 'Form',
        definitionOfDone: 'Updated definition',
      },
    });
    expect(updateTask.status()).toBe(200);
    const updateProgress = await request.post(`${apiBase}/api/tasks/${taskAId}/progress`, {
      headers: taskHeaders,
      data: { completionPercentage: 40, notes: 'Work in progress', blockers: 'Waiting for review' },
    });
    expect(updateProgress.status()).toBe(200);
    const progressRead = await request.get(`${apiBase}/api/tasks/${taskAId}/progress`, { headers: taskHeaders });
    expect(progressRead.status()).toBe(200);
    const progressBody = await progressRead.json();
    expect(JSON.stringify(progressBody)).toContain('Waiting for review');

    const subtaskCreate = await request.post(`${apiBase}/api/tasks/${taskAId}/subtasks`, {
      headers: taskHeaders, data: { subtaskName: 'Draft', description: 'Initial' },
    });
    expect(subtaskCreate.status()).toBe(201);
    const subtask = await subtaskCreate.json();
    const subtaskId = subtask.subtaskId ?? subtask.SubtaskId;
    const subtaskUpdate = await request.put(`${apiBase}/api/tasks/${taskAId}/subtasks/${subtaskId}`, {
      headers: taskHeaders, data: { subtaskName: 'Draft revised', description: 'Updated', status: 1, orderIndex: 2 },
    });
    expect(subtaskUpdate.status()).toBe(200);
    expect((await request.get(`${apiBase}/api/tasks/${taskAId}/subtasks`, { headers: taskHeaders })).status()).toBe(200);

    const prerequisiteResponse = await request.post(`${apiBase}/api/tasks`, {
      headers: taskHeaders,
      data: {
        projectId: projAId, taskName: `Prerequisite ${suffix}`, priority: 1,
        assignedTo: userAId, startDate: '2026-12-01', dueDate: '2026-12-20',
        submitMethod: 'Form', definitionOfDone: 'Prerequisite task',
      },
    });
    expect(prerequisiteResponse.status()).toBe(201);
    const prerequisite = await prerequisiteResponse.json();
    const dependencyCreate = await request.post(`${apiBase}/api/tasks/${taskAId}/dependencies`, {
      headers: taskHeaders, data: { dependsOnTaskId: prerequisite.taskId, dependencyType: 0 },
    });
    expect(dependencyCreate.status()).toBe(201);
    const dependency = await dependencyCreate.json();
    expect((await request.post(`${apiBase}/api/tasks/${prerequisite.taskId}/dependencies`, {
      headers: taskHeaders, data: { dependsOnTaskId: taskAId, dependencyType: 0 },
    })).status()).toBe(409); // A reverse edge would form a cycle.
    expect((await request.post(`${apiBase}/api/tasks/${taskAId}/dependencies`, {
      headers: taskHeaders, data: { dependsOnTaskId: taskB.taskId, dependencyType: 0 },
    })).status()).toBe(404); // Tenant A cannot depend on Tenant B's task.
    expect((await request.get(`${apiBase}/api/tasks/${taskAId}/dependencies`, { headers: taskHeaders })).status()).toBe(200);
    expect((await request.delete(`${apiBase}/api/tasks/${taskAId}/dependencies/${dependency.dependencyId}`, {
      headers: taskHeaders,
    })).status()).toBe(204);

    const commentCreate = await request.post(`${apiBase}/api/tasks/${taskAId}/comments`, {
      headers: taskHeaders, data: { content: 'Synthetic lifecycle comment' },
    });
    expect(commentCreate.status()).toBe(201);
    const comment = await commentCreate.json();
    expect((await request.get(`${apiBase}/api/tasks/${taskAId}/comments`, { headers: taskHeaders })).status()).toBe(200);
    expect((await request.get(`${apiBase}/api/tasks/${taskAId}/comments`, {
      headers: { Authorization: `Bearer ${mfaTokenB}` },
    })).status()).toBe(404);
    expect((await request.delete(`${apiBase}/api/tasks/${taskAId}/comments/${comment.commentId}`, {
      headers: taskHeaders,
    })).status()).toBe(204);

    const attachmentCreate = await request.post(`${apiBase}/api/tasks/${taskAId}/attachments`, {
      headers: taskHeaders,
      multipart: { file: { name: `synthetic-${suffix}.txt`, mimeType: 'text/plain', buffer: Buffer.from('synthetic attachment') } },
    });
    expect(attachmentCreate.status()).toBe(201);
    const attachment = await attachmentCreate.json();
    const attachmentId = attachment.attachmentId ?? attachment.AttachmentId;
    const attachmentDownload = await request.get(`${apiBase}/api/tasks/${taskAId}/attachments/${attachmentId}`, { headers: taskHeaders });
    expect(attachmentDownload.status()).toBe(200);
    expect((await request.get(`${apiBase}/api/tasks/${taskAId}/attachments/${attachmentId}`, { headers: { Authorization: `Bearer ${mfaTokenB}` } })).status()).toBe(404);
    expect(await attachmentDownload.text()).toBe('synthetic attachment');
    expect((await request.delete(`${apiBase}/api/tasks/${taskAId}/attachments/${attachmentId}`, { headers: taskHeaders })).status()).toBe(204);
    expect((await request.delete(`${apiBase}/api/tasks/${taskAId}/subtasks/${subtaskId}`, { headers: taskHeaders })).status()).toBe(204);

    const completeProgress = await request.post(`${apiBase}/api/tasks/${taskAId}/progress`, {
      headers: taskHeaders, data: { completionPercentage: 100, notes: 'Complete', blockers: '' },
    });
    expect(completeProgress.status()).toBe(200);
    const persistedTask = await request.get(`${apiBase}/api/tasks/${taskAId}`, { headers: taskHeaders });
    expect(persistedTask.status()).toBe(200);
    const persistedTaskBody = await persistedTask.json();
    expect(persistedTaskBody.taskName).toBe(`Lifecycle task updated ${suffix}`);
    expect(persistedTaskBody.completionPercentage).toBe(100);
    expect(persistedTaskBody.status).toBe(2);
    expect((await request.get(`${apiBase}/api/tasks/${taskAId}`, {
      headers: { Authorization: `Bearer ${mfaTokenB}` },
    })).status()).toBe(404);

    // 6. Billing summary, plans, entitlements & usage (Journeys 15 & 16)
    const billingPlans = await request.get(`${apiBase}/api/billing/plans`, {
      headers: { Authorization: `Bearer ${mfaTokenA}` },
    });
    expect(billingPlans.status()).toBe(200);

    const billingSummary = await request.get(`${apiBase}/api/billing/summary`, {
      headers: { Authorization: `Bearer ${mfaTokenA}` },
    });
    expect(billingSummary.status()).toBe(200);

    const entitlements = await request.get(`${apiBase}/api/tenant/entitlements`, {
      headers: { Authorization: `Bearer ${mfaTokenA}` },
    });
    expect(entitlements.status()).toBe(200);

    const usage = await request.get(`${apiBase}/api/tenant/usage`, {
      headers: { Authorization: `Bearer ${mfaTokenA}` },
    });
    expect(usage.status()).toBe(200);

    // Unsigned/unconfigured webhook must fail closed (401 or 503)
    const badWebhook = await request.post(`${apiBase}/api/billing/webhooks`, {
      data: { eventId: 'evt-bad', eventType: 'checkout.session.completed' },
    });
    expect([401, 503]).toContain(badWebhook.status());

    // 7. Organization, Search, Knowledge Base ACL, Leave, Payroll, Communications, Export & Platform boundary (Journeys 7, 9, 10, 13, 14, 17, 18, 19)
    const depts = await request.get(`${apiBase}/api/departments`, {
      headers: { Authorization: `Bearer ${mfaTokenA}` },
    });
    expect(depts.status()).toBe(200);

    const searchRes = await request.get(`${apiBase}/api/search?q=Alpha`, {
      headers: { Authorization: `Bearer ${mfaTokenA}` },
    });
    expect(searchRes.status()).toBe(200);

    const kbCreate = await request.post(`${apiBase}/api/knowledge/collections`, {
      headers: { Authorization: `Bearer ${mfaTokenA}` },
      data: { name: `Alpha KB ${suffix}`, description: 'E2E collection' },
    });
    expect([200, 201]).toContain(kbCreate.status());
    const kbBody = await kbCreate.json();
    const kbId = kbBody.collectionId ?? kbBody.id;
    const kbListB = await request.get(`${apiBase}/api/knowledge/collections`, {
      headers: { Authorization: `Bearer ${mfaTokenB}` },
    });
    expect(kbListB.status()).toBe(200);
    const kbListBJson = await kbListB.json();
    const kbItemsB = Array.isArray(kbListBJson) ? kbListBJson : (kbListBJson.items || []);
    expect(kbItemsB.some((c) => (c.collectionId ?? c.id) === kbId)).toBe(false);

    const leaveTypes = await request.get(`${apiBase}/api/leave/types`, {
      headers: { Authorization: `Bearer ${mfaTokenA}` },
    });
    expect(leaveTypes.status()).toBe(200);

    const payrollPeriods = await request.get(`${apiBase}/api/payroll/periods`, {
      headers: { Authorization: `Bearer ${mfaTokenA}` },
    });
    expect(payrollPeriods.status()).toBe(200);

    const commOverview = await request.get(`${apiBase}/api/communications/overview`, {
      headers: { Authorization: `Bearer ${mfaTokenA}` },
    });
    expect(commOverview.status()).toBe(200);

    const exportHistory = await request.get(`${apiBase}/api/tenant-export/history`, {
      headers: { Authorization: `Bearer ${mfaTokenA}` },
    });
    expect(exportHistory.status()).toBe(200);

    // Non-platform-admin must be denied platform-admin endpoints (403)
    const platformDenied = await request.get(`${apiBase}/api/platform/tenants`, {
      headers: { Authorization: `Bearer ${mfaTokenA}` },
    });
    expect(platformDenied.status()).toBe(403);

    // 8. Session management, password-reset negative check, & logout (Journeys 2 & 3)
    const sessionsRes = await request.get(`${apiBase}/api/auth/sessions`, {
      headers: { Authorization: `Bearer ${mfaTokenA}` },
    });
    expect(sessionsRes.status()).toBe(200);

    const badReset = await request.post(`${apiBase}/api/auth/reset-password`, {
      data: { token: 'invalid-reset-token', email: emailA, newPassword: 'AnotherStrong!Password123', confirmPassword: 'AnotherStrong!Password123' },
    });
    expect(badReset.status()).toBe(400);

    const logoutRes = await request.post(`${apiBase}/api/auth/logout`, {
      headers: { Authorization: `Bearer ${mfaTokenA}` },
    });
    expect(logoutRes.status()).toBe(200);

    // Revoked session token must fail immediately on subsequent API call
    const afterLogout = await request.get(`${apiBase}/api/projects`, {
      headers: { Authorization: `Bearer ${mfaTokenA}` },
    });
    expect(afterLogout.status()).toBe(401);

    // 9. Browser login UI verification
    await page.goto('/login');
    await page.locator('input[type="email"]').fill(emailA);
    await page.locator('input[type="password"]').fill(password);
    await expect(page.locator('button[type="submit"]')).toBeVisible();
  });
});
