// R4-2 Foundation: Centralized AuditLogger with automatic secret redaction
import { redactSecrets } from "./provider_egress.mjs";

export class InMemoryAuditLogger {
  constructor() {
    this.events = [];
  }

  async log({ companyId, actorUserId, action, entityType, entityId = null, correlationId = "", details = {} }) {
    const safeDetails = JSON.parse(redactSecrets(JSON.stringify(details ?? {})));
    const entry = {
      id: this.events.length + 1,
      companyId: Number(companyId),
      actorUserId: Number(actorUserId || 0),
      action: String(action),
      entityType: String(entityType),
      entityId: entityId !== null ? String(entityId) : null,
      correlationId: String(correlationId || ""),
      details: safeDetails,
      createdAt: new Date().toISOString(),
    };
    this.events.push(entry);
    return entry;
  }

  async listByTenant(companyId, limit = 50) {
    const cid = Number(companyId);
    const lim = Math.min(Math.max(Number(limit || 50), 1), 200);
    return this.events.filter((e) => e.companyId === cid).slice(-lim).reverse();
  }
}
