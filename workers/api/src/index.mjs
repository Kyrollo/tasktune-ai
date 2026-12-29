// Isolated ES-3 Core API Worker entrypoint (reuses tasktune-es2-api-probe + tasktune-es2-test D1).
// Keeps PasswordHasherPort decoupled (Option A: .NET BCrypt; no new password hashing on Workers).
import { createCoreApiApp } from "./app.mjs";
import { createJwtTenantResolver } from "./middleware/auth.mjs";
import { createLegacyBcryptOnlyAdapter } from "./ports/password_hasher.mjs";
import { verifyBcrypt } from "../../es2-feasibility/src/bcrypt_pure.mjs";

const EPHEMERAL_FALLBACK_KEY = "es3-isolated-preview-test-jwt-secret-min-32b";

const app = createCoreApiApp({
  passwordHasher: createLegacyBcryptOnlyAdapter(verifyBcrypt),
  resolveTenantContext: createJwtTenantResolver({
    getJwtSecret: (env) => env.JWT_SECRET_KEY || EPHEMERAL_FALLBACK_KEY,
    issuer: "TaskTune",
    audience: "TaskTuneClient",
  }),
});

export class TenantRateLimiterDO {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
  }
  async fetch() {
    return new Response(JSON.stringify({ ok: true, preserved: true }), {
      headers: { "content-type": "application/json" },
    });
  }
}

export default {
  async fetch(request, env, ctx) {
    return app.fetch(request, env, ctx);
  },
};
