// Track X1 — Pure tenant lifecycle state machine & action policy (zero side effects).
import { GatewayError } from "./errors.mjs";

export const LIFECYCLE_STATES = Object.freeze([
  "pending_verification",
  "provisioning",
  "trialing",
  "active",
  "past_due",
  "suspended",
  "cancellation_pending",
  "deletion_pending",
  "deleted",
]);

export const ACTION_CLASSES = Object.freeze([
  "login",
  "read",
  "write",
  "ai",
  "upload",
  "export",
  "billing_pay",
  "jobs",
  "reactivate",
]);

export const ALLOWED_TRANSITIONS = Object.freeze({
  pending_verification: Object.freeze(["provisioning", "suspended", "deletion_pending"]),
  provisioning: Object.freeze(["trialing", "active", "suspended", "deletion_pending"]),
  trialing: Object.freeze(["active", "past_due", "suspended", "cancellation_pending"]),
  active: Object.freeze(["past_due", "suspended", "cancellation_pending"]),
  past_due: Object.freeze(["active", "suspended", "cancellation_pending"]),
  suspended: Object.freeze(["active", "trialing", "cancellation_pending", "deletion_pending"]),
  cancellation_pending: Object.freeze(["active", "suspended", "deletion_pending"]),
  deletion_pending: Object.freeze(["active", "deleted"]),
  deleted: Object.freeze([]),
});

const STATE_ACTION_POLICY = Object.freeze({
  pending_verification: Object.freeze({
    login: true, read: true, write: false, ai: false, upload: false, export: false, billing_pay: true, jobs: false, reactivate: false,
  }),
  provisioning: Object.freeze({
    login: true, read: true, write: false, ai: false, upload: false, export: false, billing_pay: true, jobs: false, reactivate: false,
  }),
  trialing: Object.freeze({
    login: true, read: true, write: true, ai: true, upload: true, export: true, billing_pay: true, jobs: true, reactivate: false,
  }),
  active: Object.freeze({
    login: true, read: true, write: true, ai: true, upload: true, export: true, billing_pay: true, jobs: true, reactivate: false,
  }),
  past_due: Object.freeze({
    login: true, read: true, write: false, ai: false, upload: false, export: true, billing_pay: true, jobs: false, reactivate: true,
  }),
  suspended: Object.freeze({
    login: true, read: false, write: false, ai: false, upload: false, export: true, billing_pay: false, jobs: false, reactivate: true,
  }),
  cancellation_pending: Object.freeze({
    login: true, read: true, write: false, ai: false, upload: false, export: true, billing_pay: true, jobs: false, reactivate: true,
  }),
  deletion_pending: Object.freeze({
    login: true, read: true, write: false, ai: false, upload: false, export: true, billing_pay: false, jobs: false, reactivate: true,
  }),
  deleted: Object.freeze({
    login: false, read: false, write: false, ai: false, upload: false, export: false, billing_pay: false, jobs: false, reactivate: false,
  }),
});

export function canTransition(fromState, toState) {
  const allowed = ALLOWED_TRANSITIONS[fromState];
  return Array.isArray(allowed) && allowed.includes(toState);
}

export function assertLifecycleTransition(fromState, toState) {
  if (!canTransition(fromState, toState)) {
    throw new GatewayError(409, "INVALID_LIFECYCLE_TRANSITION", `Cannot transition tenant lifecycle from '${fromState}' to '${toState}'.`);
  }
}

export function isActionAllowedInLifecycle(state, actionClass) {
  const policy = STATE_ACTION_POLICY[state];
  if (!policy) return false;
  return Boolean(policy[actionClass]);
}

export function classifySuspensionCategory({ lifecycleState, stateReason = null, subscriptionStatus = null } = {}) {
  if (String(lifecycleState || "").toLowerCase() !== "suspended") return null;
  // Normalize underscores/hyphens so snake_case reasons like `subscription_deleted` match word boundaries.
  const reason = String(stateReason || "").replace(/[_-]+/g, " ").trim();
  if (/\b(security|abuse|fraud|compromise|phishing|malware|attack|breach|violation|spam)\b/i.test(reason)) {
    return "security";
  }
  if (/\b(subscription|billing|payment|non payment|unpaid|invoice|past due|cancel|cancelled|canceled|expired|renewal|renew|trial|chargeback)\b/i.test(reason)) {
    return "subscription";
  }
  if (/\b(admin|administrative|compliance|legal|court|manual|governance|audit|review|investigation)\b/i.test(reason)) {
    return "administrative";
  }
  const sub = String(subscriptionStatus || "").trim().toLowerCase();
  if (["pastdue", "past_due", "canceled", "cancelled", "expired", "unpaid"].includes(sub)) {
    return "subscription";
  }
  return "administrative";
}

export function classifyDataPlaneAction(method, path) {
  const m = String(method || "GET").toUpperCase();
  const p = String(path || "").toLowerCase();
  if (p.startsWith("/api/tenant-export")) return "export";
  if (p.startsWith("/api/billing")) return "billing_pay";
  if (p.startsWith("/api/jobs")) return "jobs";
  if (p.startsWith("/api/auth/workspaces") || p.startsWith("/api/auth/switch-workspace")) return "login";
  if (p.startsWith("/api/tenant/entitlements") || p.startsWith("/api/tenant/usage") || p.startsWith("/api/onboarding/state")) return "read";
  if (
    p.startsWith("/api/ai/") ||
    p.startsWith("/api/chatbot/") ||
    p.startsWith("/api/agents/") ||
    p === "/api/tasks/ai-recommendation" ||
    p === "/api/communications/recommendation" ||
    p === "/api/reports/ai-generate" ||
    /^\/api\/tasks\/\d+\/(guidance\/generate|progress\/ai-analyze)$/.test(p)
  ) {
    return "ai";
  }
  if (p.includes("/attachments")) return m === "GET" ? "read" : "upload";
  if (m === "GET" || m === "HEAD" || m === "OPTIONS") return "read";
  return "write";
}
