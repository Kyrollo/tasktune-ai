// R4-2 Foundation: RateLimiter interface + in-memory sliding-window test double
// Production will back this with SQLite Durable Object per tenant.
import { GatewayError } from "./errors.mjs";

export class InMemoryRateLimiter {
  constructor({ maxRequests = 120, windowMs = 60_000 } = {}) {
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
    this.buckets = new Map();
  }

  async consume(key, nowMs = Date.now()) {
    const cutoff = nowMs - this.windowMs;
    const arr = (this.buckets.get(key) || []).filter((t) => t > cutoff);
    if (arr.length >= this.maxRequests) {
      const retrySec = Math.max(1, Math.ceil((arr[0] + this.windowMs - nowMs) / 1000));
      throw new GatewayError(429, "RATE_LIMIT_EXCEEDED", "Rate limit exceeded.", {
        "retry-after": String(retrySec),
      });
    }
    arr.push(nowMs);
    this.buckets.set(key, arr);
    return { allowed: true, remaining: this.maxRequests - arr.length };
  }
}
