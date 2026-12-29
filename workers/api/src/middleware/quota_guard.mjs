// ES-10 Free-Tier Daily Quota Guard (70% warn, 85% shed non-critical, 95% reject 503 Retry-After).
export function evaluateQuotaDecision({ used, limit, isCritical = true }) {
  if (!Number.isFinite(limit) || limit <= 0) {
    return { action: "allow", ratio: 0, warningHeader: null, status: 200 };
  }
  const ratio = Math.max(0, used / limit);
  if (ratio >= 0.95) {
    return { action: "reject", ratio, warningHeader: "quota-critical-95", status: 503, retryAfterSec: 3600 };
  }
  if (ratio >= 0.85 && !isCritical) {
    return { action: "shed", ratio, warningHeader: "quota-shed-85", status: 503, retryAfterSec: 900 };
  }
  if (ratio >= 0.70) {
    return { action: "allow", ratio, warningHeader: "quota-warn-70", status: 200 };
  }
  return { action: "allow", ratio, warningHeader: null, status: 200 };
}
