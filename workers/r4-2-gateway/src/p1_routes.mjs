// Phase 3 Modularized D1 Route Orchestrator
// Delegates cleanly to domain route modules (identity, work, collaboration, governance).
// Zero direct SQL — all persistence stays inside allowlisted repositories.

import { D1TenantScopedRepository } from "./core/d1_sql_repo.mjs";
import { handleIdentityRoutes } from "./modules/identity/routes.mjs";
import { handleWorkRoutes } from "./modules/work/routes.mjs";
import { handleCollaborationRoutes } from "./modules/collaboration/routes.mjs";
import { handleGovernanceRoutes } from "./modules/governance/routes.mjs";
import { handleHrRoutes } from "./modules/hr/routes.mjs";
import { handleAgentRoutes } from "./modules/agents/routes.mjs";

export async function handleP1D1Route({ request, env, path, url, tenant, correlationId, sessionManager = null }) {
  const ctx = {
    request,
    env,
    path,
    url,
    tenant,
    repo: new D1TenantScopedRepository(env.DB, tenant),
    correlationId,
    sessionManager,
  };
  return (
    (await handleIdentityRoutes(ctx)) ||
    (await handleWorkRoutes(ctx)) ||
    (await handleCollaborationRoutes(ctx)) ||
    (await handleGovernanceRoutes(ctx)) ||
    (await handleHrRoutes(ctx)) ||
    (await handleAgentRoutes(ctx)) ||
    null
  );
}
