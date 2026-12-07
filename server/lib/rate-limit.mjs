export const CREDIT_GUARD = Object.freeze({
  maxTitleChars: 120,
  maxPromptChars: 1800,
  minPromptChars: 24,
  maxOutputTokensPerModel: Number(process.env.COUNCIL_MAX_OUTPUT_TOKENS) || 900,
  rateLimitMax: Number(process.env.COUNCIL_RATE_LIMIT_MAX) || 12,
  rateLimitWindowMs: Number(process.env.COUNCIL_RATE_LIMIT_WINDOW_MS) || 10 * 60 * 1000,
});

const ALLOWED_TEMPLATES = new Set(["incident", "rfc", "release", "escalation"]);
const ALLOWED_POSTURES = new Set(["balanced", "strict", "velocity"]);

/**
 * Per-IP sliding-window rate limiter to protect Netlify's free 300 monthly credits.
 * ponytail: In-memory Map resets on serverless cold start; upgrade to Netlify Blobs/KV if multi-region hard enforcement is ever needed.
 */
export class SlidingWindowRateLimiter {
  constructor({ maxRequests = CREDIT_GUARD.rateLimitMax, windowMs = CREDIT_GUARD.rateLimitWindowMs } = {}) {
    this.maxRequests = Math.max(1, Number(maxRequests) || 12);
    this.windowMs = Math.max(1000, Number(windowMs) || 600000);
    this.buckets = new Map();
  }

  check(key, now = Date.now()) {
    const bucketKey = String(key || "unknown");
    const cutoff = now - this.windowMs;
    const prev = this.buckets.get(bucketKey) || [];
    const active = prev.filter((ts) => ts > cutoff);

    if (active.length >= this.maxRequests) {
      const oldest = active[0];
      const retryAfterSec = Math.max(1, Math.ceil((oldest + this.windowMs - now) / 1000));
      this.buckets.set(bucketKey, active);
      return {
        allowed: false,
        remaining: 0,
        limit: this.maxRequests,
        retryAfterSec,
        resetAt: new Date(oldest + this.windowMs).toISOString(),
      };
    }

    active.push(now);
    this.buckets.set(bucketKey, active);

    // Opportunistic pruning when map grows large
    if (this.buckets.size > 500) {
      for (const [k, stamps] of this.buckets.entries()) {
        if (!stamps.some((ts) => ts > cutoff)) this.buckets.delete(k);
      }
    }

    return {
      allowed: true,
      remaining: Math.max(0, this.maxRequests - active.length),
      limit: this.maxRequests,
      retryAfterSec: 0,
      resetAt: new Date(active[0] + this.windowMs).toISOString(),
    };
  }

  reset() {
    this.buckets.clear();
  }
}

export const defaultRateLimiter = new SlidingWindowRateLimiter();

/**
 * Strip ASCII control bytes (except newline/tab) and normalize whitespace.
 */
export function sanitizeText(value, maxChars) {
  if (typeof value !== "string") return "";
  const cleaned = value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .replace(/\r\n/g, "\n")
    .trim();
  if (cleaned.length <= maxChars) return cleaned;
  return cleaned.slice(0, maxChars).trim();
}

/**
 * Validate and sanitize an incoming council deliberation request payload.
 */
export function validateCouncilInput(rawBody) {
  if (!rawBody || typeof rawBody !== "object") {
    return { ok: false, error: "Request body must be a JSON object." };
  }

  const templateId = ALLOWED_TEMPLATES.has(rawBody.templateId) ? rawBody.templateId : "incident";
  const posture = ALLOWED_POSTURES.has(rawBody.posture) ? rawBody.posture : "balanced";
  const title = sanitizeText(rawBody.title || "", CREDIT_GUARD.maxTitleChars);
  const prompt = sanitizeText(rawBody.prompt || "", CREDIT_GUARD.maxPromptChars);

  if (prompt.length < CREDIT_GUARD.minPromptChars) {
    return {
      ok: false,
      error: `Provide at least ${CREDIT_GUARD.minPromptChars} characters of engineering context so all 3 models can produce grounded verdicts.`,
    };
  }

  return {
    ok: true,
    value: {
      templateId,
      posture,
      title: title || "Untitled Engineering Decision",
      prompt,
      truncated: typeof rawBody.prompt === "string" && rawBody.prompt.trim().length > CREDIT_GUARD.maxPromptChars,
    },
  };
}
