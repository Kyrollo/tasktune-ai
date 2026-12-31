// Cloudflare Workers Free entrypoint for TaskTune SaaS Gateway (Revision 4)
// Exports:
//   - default { fetch, scheduled } (bounded D1 async_jobs polling cron — NOT production queue SLA)
//   - AbuseLimiterDO (SQLite-backed EU Durable Object for auth/Turnstile abuse protection only)
import { createR42Gateway } from "./router.mjs";
import { AbuseLimiterDO } from "./core/abuse_limiter_do.mjs";
import { drainBoundedAsyncJobsCron } from "./core/region_and_free_controls.mjs";
import { drainTransactionalEmailOutbox } from "./core/email_service.mjs";
import { runSubscriptionLifecycleSweep } from "./core/billing_service.mjs";

const gateway = createR42Gateway();

export { AbuseLimiterDO };

export default {
  async fetch(request, env, ctx) {
    return gateway.fetch(request, env, ctx);
  },
  async scheduled(_event, env) {
    if (!env?.DB) return;
    await drainBoundedAsyncJobsCron(env.DB, {
      maxBatch: Number(env?.CRON_MAX_BATCH || 5),
      maxCpuMs: Number(env?.CRON_MAX_CPU_MS || 8),
    });
    await drainTransactionalEmailOutbox(env.DB, env, {
      maxBatch: Number(env?.EMAIL_CRON_MAX_BATCH || 10),
      maxCpuMs: Number(env?.EMAIL_CRON_MAX_CPU_MS || 6),
    });
    await runSubscriptionLifecycleSweep(env.DB, env, {
      maxTenants: Number(env?.BILLING_CRON_MAX_TENANTS || 50),
      executeDeletions: env?.ALLOW_AUTO_TENANT_DELETION === "true",
      triggerSource: "cron",
    });
  },
};
