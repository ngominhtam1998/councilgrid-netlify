import test from "node:test";
import assert from "node:assert/strict";
import {
  buildProviderEndpoint,
  extractJsonObject,
  normalizeModelAnalysis,
  inspectGatewayEnv,
  redactEndpointUrl,
  runLiveGatewayCouncil,
} from "../server/lib/gateway.mjs";
import { analyzeConsensus, buildDecisionExports } from "../server/lib/consensus.mjs";
import { SlidingWindowRateLimiter, validateCouncilInput, sanitizeText } from "../server/lib/rate-limit.mjs";
import { getTemplateById, WORK_TEMPLATES, buildOfflineReplay } from "../server/lib/templates.mjs";
import { createCouncilHandler } from "../netlify/functions/council.mjs";
import { createGatewayStatusHandler } from "../netlify/functions/gateway-status.mjs";
import { startLocalServer } from "../scripts/dev_server.mjs";

function makeJsonResponse(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function sampleAnalysisPayload(overrides = {}) {
  return {
    verdict: "CAUTION",
    actionLabel: "HOLD",
    confidence: 85,
    headline: "Verify rollback safety before releasing auth token changes.",
    arguments: [
      "Read-replica rollback path is untested under staging load.",
      "45m soak does not cover JWKS key rotation boundaries.",
      "Decoupling schema migration reduces incident blast radius.",
    ],
    uniqueRisk: {
      title: "Untested replica rollback stalls replication during emergency revert",
      severity: "HIGH",
      category: "ROLLBACK",
      mitigation: "Execute rollback rehearsal on staging replica snapshot first.",
    },
    nextStep: "Run replica rollback rehearsal and decouple migration PR.",
    ...overrides,
  };
}

// ============================================================================
// 1. Endpoint URL Builders & Redaction
// ============================================================================

test("01. buildProviderEndpoint normalizes OpenAI URLs cleanly", () => {
  assert.equal(
    buildProviderEndpoint("openai", "https://api.netlify.com/ai-gateway/openai/v1/", "gpt-5.4-nano"),
    "https://api.netlify.com/ai-gateway/openai/v1/chat/completions"
  );
  assert.equal(
    buildProviderEndpoint("openai", "https://api.netlify.com/ai-gateway/openai", "gpt-5.4-nano"),
    "https://api.netlify.com/ai-gateway/openai/v1/chat/completions"
  );
  assert.equal(
    buildProviderEndpoint("openai", "https://gw.example.com/v1/chat/completions", "gpt-5.4-nano"),
    "https://gw.example.com/v1/chat/completions"
  );
});

test("02. buildProviderEndpoint normalizes Google Gemini URLs per Netlify docs", () => {
  assert.equal(
    buildProviderEndpoint("gemini", "https://api.netlify.com/ai-gateway/gemini/", "gemini-3.5-flash-lite"),
    "https://api.netlify.com/ai-gateway/gemini/v1beta/models/gemini-3.5-flash-lite:generateContent"
  );
  assert.equal(
    buildProviderEndpoint("gemini", "https://api.netlify.com/ai-gateway/gemini/v1beta", "gemini-3.8-flash"),
    "https://api.netlify.com/ai-gateway/gemini/v1beta/models/gemini-3.8-flash:generateContent"
  );
});

test("03. buildProviderEndpoint normalizes Anthropic URLs without duplicating /v1", () => {
  assert.equal(
    buildProviderEndpoint("anthropic", "https://api.netlify.com/ai-gateway/anthropic", "claude-haiku-5-5"),
    "https://api.netlify.com/ai-gateway/anthropic/v1/messages"
  );
  assert.equal(
    buildProviderEndpoint("anthropic", "https://api.netlify.com/ai-gateway/anthropic/v1/", "claude-haiku-5-5"),
    "https://api.netlify.com/ai-gateway/anthropic/v1/messages"
  );
});

test("04. redactEndpointUrl strips query tokens and deep paths", () => {
  assert.equal(
    redactEndpointUrl("https://api.netlify.com/api/v1/ai-gateway/secret-segment?token=abc123"),
    "https://api.netlify.com/api/v1/ai-gateway"
  );
  assert.equal(redactEndpointUrl(""), null);
});

// ============================================================================
// 2. JSON Extraction & Strict Schema Normalization
// ============================================================================

test("05. extractJsonObject handles raw JSON, markdown fences, and surrounded prose", () => {
  assert.deepEqual(extractJsonObject('{"verdict":"APPROVE"}'), { verdict: "APPROVE" });
  assert.deepEqual(extractJsonObject("```json\n{\"verdict\":\"BLOCK\"}\n```"), { verdict: "BLOCK" });
  assert.deepEqual(extractJsonObject("Analysis follows:\n{\"verdict\":\"CAUTION\",\"confidence\":80}\nDone."), {
    verdict: "CAUTION",
    confidence: 80,
  });
  assert.throws(() => extractJsonObject("no json here"));
});

test("06. normalizeModelAnalysis clamps invalid verdicts, confidence, and fills missing args", () => {
  const tpl = getTemplateById("release");
  const normalized = normalizeModelAnalysis(
    {
      verdict: "UNKNOWN",
      actionLabel: "INVALID_ACTION",
      confidence: 145,
      headline: "Needs verification.",
      arguments: ["Only one point"],
      uniqueRisk: { title: "Edge cache drift", severity: "EXTREME", category: "WEIRD" },
    },
    tpl
  );
  assert.equal(normalized.verdict, "CAUTION");
  assert.equal(normalized.actionLabel, "HOLD");
  assert.equal(normalized.confidence, 99);
  assert.equal(normalized.arguments.length, 3);
  assert.equal(normalized.uniqueRisk.severity, "MEDIUM");
  assert.equal(normalized.uniqueRisk.category, "RELIABILITY");
});

// ============================================================================
// 3. Gateway Env Inspection & Secret Safety
// ============================================================================

test("07. inspectGatewayEnv reports local-preview cleanly when no Gateway vars exist", () => {
  const status = inspectGatewayEnv({});
  assert.equal(status.mode, "local-preview");
  assert.equal(status.liveReady, false);
  assert.equal(status.activeProviderCount, 0);
  assert.equal(status.creditGuard.userApiKeysRequired, 0);
});

test("08. inspectGatewayEnv detects all 3 Netlify AI Gateway providers and NEVER leaks keys", () => {
  const env = {
    NETLIFY: "true",
    OPENAI_BASE_URL: "https://gw.netlify.example/openai/v1",
    OPENAI_API_KEY: "nf_secret_openai_999",
    GOOGLE_GEMINI_BASE_URL: "https://gw.netlify.example/gemini",
    GEMINI_API_KEY: "nf_secret_gemini_888",
    ANTHROPIC_BASE_URL: "https://gw.netlify.example/anthropic",
    ANTHROPIC_API_KEY: "nf_secret_anthropic_777",
    NETLIFY_AI_GATEWAY_URL: "https://gw.netlify.example/ai",
    NETLIFY_AI_GATEWAY_KEY: "nf_secret_gateway_666",
  };
  const status = inspectGatewayEnv(env);
  const serialized = JSON.stringify(status);
  assert.equal(status.mode, "live-gateway");
  assert.equal(status.liveReady, true);
  assert.equal(status.activeProviderCount, 3);
  assert.equal(status.explicitGateway.detected, true);
  assert.equal(serialized.includes("nf_secret_"), false);
});

// ============================================================================
// 4. Live Multi-Provider Gateway Routing & Partial Failure Resilience
// ============================================================================

test("09. runLiveGatewayCouncil routes OpenAI, Gemini, and Anthropic in parallel with exact protocol headers", async () => {
  const seenCalls = [];
  const mockFetch = async (url, opts) => {
    seenCalls.push({ url, headers: opts.headers, body: JSON.parse(opts.body) });

    if (url.includes("/openai/")) {
      assert.equal(opts.headers.Authorization, "Bearer gw-openai-token");
      return makeJsonResponse({
        choices: [{ message: { content: JSON.stringify(sampleAnalysisPayload({ verdict: "CAUTION", actionLabel: "HOLD" })) } }],
        usage: { prompt_tokens: 180, completion_tokens: 220 },
      });
    }
    if (url.includes("/gemini/")) {
      assert.equal(opts.headers["x-goog-api-key"], "gw-gemini-token");
      assert.ok(url.endsWith("/v1beta/models/gemini-3.5-flash-lite:generateContent"));
      return makeJsonResponse({
        candidates: [{ content: { parts: [{ text: JSON.stringify(sampleAnalysisPayload({ verdict: "APPROVE", actionLabel: "SHIP", uniqueRisk: { title: "JWKS key cache lag", severity: "MEDIUM", category: "LATENCY", mitigation: "Pre-publish next key 30m early." } })) }] } }],
        usageMetadata: { promptTokenCount: 190, candidatesTokenCount: 210 },
      });
    }
    if (url.includes("/anthropic/")) {
      assert.equal(opts.headers["x-api-key"], "gw-anthropic-token");
      assert.equal(opts.headers["anthropic-version"], "2023-06-01");
      assert.ok(url.endsWith("/v1/messages"));
      return makeJsonResponse({
        content: [{ type: "text", text: JSON.stringify(sampleAnalysisPayload({ verdict: "BLOCK", actionLabel: "BLOCK", uniqueRisk: { title: "No emergency token revocation kill switch", severity: "HIGH", category: "SECURITY", mitigation: "Add jti denylist check in Redis." } })) }],
        usage: { input_tokens: 185, output_tokens: 230 },
      });
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const env = {
    OPENAI_BASE_URL: "https://gw.netlify.test/openai/v1",
    OPENAI_API_KEY: "gw-openai-token",
    GOOGLE_GEMINI_BASE_URL: "https://gw.netlify.test/gemini",
    GEMINI_API_KEY: "gw-gemini-token",
    ANTHROPIC_BASE_URL: "https://gw.netlify.test/anthropic",
    ANTHROPIC_API_KEY: "gw-anthropic-token",
  };

  const results = await runLiveGatewayCouncil({
    templateId: "release",
    title: "Release v4.12.0",
    prompt: "Migrates OAuth session tokens to stateless Ed25519 JWTs with untested replica rollback.",
    posture: "balanced",
    env,
    fetchImpl: mockFetch,
  });

  assert.equal(seenCalls.length, 3);
  assert.equal(results.filter((r) => r.status === "ok").length, 3);
  const consensus = analyzeConsensus(results);
  assert.equal(consensus.status, "CONTESTED");
  assert.equal(consensus.quorum.active, 3);
  assert.equal(consensus.soleCatchCount, 3);
});

test("10. OpenAI adapter retries automatically with max_tokens if endpoint rejects max_completion_tokens", async () => {
  let openaiAttempts = 0;
  const mockFetch = async (url, opts) => {
    const body = JSON.parse(opts.body);
    if (url.includes("/openai/")) {
      openaiAttempts += 1;
      if (openaiAttempts === 1) {
        assert.ok(body.max_completion_tokens > 0);
        return new Response("Unsupported parameter: max_completion_tokens", { status: 400 });
      }
      assert.ok(body.max_tokens > 0);
      return makeJsonResponse({
        choices: [{ message: { content: JSON.stringify(sampleAnalysisPayload()) } }],
      });
    }
    return makeJsonResponse({ error: "unused" }, 500);
  };

  const results = await runLiveGatewayCouncil({
    templateId: "release",
    title: "Compat check",
    prompt: "Check OpenAI max_completion_tokens automatic compatibility fallback.",
    posture: "balanced",
    env: {
      OPENAI_BASE_URL: "https://gw.netlify.test/openai/v1",
      OPENAI_API_KEY: "tok",
    },
    fetchImpl: mockFetch,
  });

  assert.equal(openaiAttempts, 2);
  assert.equal(results[0].status, "ok");
});

test("11. Graceful 2/3 quorum resilience when 1 frontier provider times out or returns 503", async () => {
  const mockFetch = async (url) => {
    if (url.includes("/openai/")) {
      return makeJsonResponse({
        choices: [{ message: { content: JSON.stringify(sampleAnalysisPayload({ verdict: "BLOCK", actionLabel: "ROLLBACK" })) } }],
      });
    }
    if (url.includes("/gemini/")) {
      return new Response("Upstream overloaded", { status: 503 });
    }
    if (url.includes("/anthropic/")) {
      return makeJsonResponse({
        content: [{ type: "text", text: JSON.stringify(sampleAnalysisPayload({ verdict: "BLOCK", actionLabel: "ROLLBACK" })) }],
      });
    }
    throw new Error("unexpected");
  };

  const handler = createCouncilHandler({
    env: {
      OPENAI_BASE_URL: "https://gw.netlify.test/openai/v1",
      OPENAI_API_KEY: "k1",
      GOOGLE_GEMINI_BASE_URL: "https://gw.netlify.test/gemini",
      GEMINI_API_KEY: "k2",
      ANTHROPIC_BASE_URL: "https://gw.netlify.test/anthropic",
      ANTHROPIC_API_KEY: "k3",
    },
    fetchImpl: mockFetch,
    rateLimiter: new SlidingWindowRateLimiter({ maxRequests: 20, windowMs: 60000 }),
  });

  const req = new Request("http://localhost/api/council", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      templateId: "incident",
      title: "Partial Outage Resilience Test",
      prompt: "Redis failover caused PgBouncer queue depth spike on checkout API orders confirm.",
      posture: "balanced",
    }),
  });

  const res = await handler(req);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("X-CouncilGrid-Mode"), "live-gateway");
  assert.equal(res.headers.get("X-CouncilGrid-Providers-Active"), "2/3");

  const data = await res.json();
  assert.equal(data.consensus.status, "UNANIMOUS");
  assert.equal(data.consensus.quorum.active, 2);
  assert.deepEqual(data.consensus.quorum.degradedProviders, ["Google Gemini"]);
});

test("12. Live gateway returns honest 502 if ALL configured providers fail (never fakes offline replay)", async () => {
  const mockFetch = async () => new Response("Service unavailable", { status: 503 });
  const handler = createCouncilHandler({
    env: {
      OPENAI_BASE_URL: "https://gw.netlify.test/openai/v1",
      OPENAI_API_KEY: "k1",
    },
    fetchImpl: mockFetch,
    rateLimiter: new SlidingWindowRateLimiter({ maxRequests: 20, windowMs: 60000 }),
  });

  const req = new Request("http://localhost/api/council", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      templateId: "incident",
      title: "Total Upstream Outage Test",
      prompt: "Testing honest 502 status when all configured live providers return 503.",
    }),
  });

  const res = await handler(req);
  assert.equal(res.status, 502);
  const body = await res.json();
  assert.equal(body.mode, "live-gateway");
  assert.equal(body.consensus.quorum.active, 0);
});

// ============================================================================
// 5. Consensus Engine, Dissent Detection & Blind-Spot Clustering
// ============================================================================

test("13. analyzeConsensus detects UNANIMOUS 3-0 and CORROBORATED shared risk clustering", () => {
  const sharedRisk = {
    title: "PgBouncer connection pool saturation causes checkout timeout",
    severity: "HIGH",
    category: "LATENCY",
    mitigation: "Throttle webhook workers immediately.",
  };
  const models = [
    { providerId: "openai", providerName: "OpenAI", model: "gpt-5.4-nano", status: "ok", latencyMs: 500, analysis: sampleAnalysisPayload({ verdict: "BLOCK", confidence: 90, uniqueRisk: sharedRisk }) },
    { providerId: "gemini", providerName: "Google Gemini", model: "gemini-3.5-flash-lite", status: "ok", latencyMs: 420, analysis: sampleAnalysisPayload({ verdict: "BLOCK", confidence: 88, uniqueRisk: { ...sharedRisk, title: "PgBouncer connection pool saturation triggers checkout timeouts" } }) },
    { providerId: "anthropic", providerName: "Anthropic", model: "claude-haiku-5-5", status: "ok", latencyMs: 610, analysis: sampleAnalysisPayload({ verdict: "BLOCK", confidence: 92, uniqueRisk: { ...sharedRisk, title: "Checkout timeout from PgBouncer connection pool saturation" } }) },
  ];

  const consensus = analyzeConsensus(models);
  assert.equal(consensus.status, "UNANIMOUS");
  assert.equal(consensus.code, "3-0");
  assert.equal(consensus.dissenters.length, 0);
  assert.equal(consensus.blindSpots.length, 1);
  assert.equal(consensus.blindSpots[0].signalType, "CORROBORATED");
  assert.equal(consensus.soleCatchCount, 0);
});

test("14. analyzeConsensus detects SPLIT 2-1, dissenter direction, and prioritizes SOLE_CATCH blind spots first", () => {
  const models = [
    {
      providerId: "openai",
      providerName: "OpenAI",
      model: "gpt-5.4-nano",
      status: "ok",
      latencyMs: 500,
      analysis: sampleAnalysisPayload({
        verdict: "CAUTION",
        uniqueRisk: { title: "Stripe webhook queue backlog floods database pool", severity: "MEDIUM", category: "LATENCY", mitigation: "Clamp concurrency." },
      }),
    },
    {
      providerId: "gemini",
      providerName: "Google Gemini",
      model: "gemini-3.5-flash-lite",
      status: "ok",
      latencyMs: 450,
      analysis: sampleAnalysisPayload({
        verdict: "CAUTION",
        uniqueRisk: { title: "Database pool flooded by Stripe webhook queue backlog", severity: "MEDIUM", category: "LATENCY", mitigation: "Clamp concurrency." },
      }),
    },
    {
      providerId: "anthropic",
      providerName: "Anthropic",
      model: "claude-haiku-5-5",
      status: "ok",
      latencyMs: 700,
      analysis: sampleAnalysisPayload({
        verdict: "BLOCK",
        actionLabel: "BLOCK",
        uniqueRisk: { title: "Missing JWT revocation kill switch exposes hijacked sessions", severity: "HIGH", category: "SECURITY", mitigation: "Add jti denylist." },
      }),
    },
  ];

  const consensus = analyzeConsensus(models);
  assert.equal(consensus.status, "SPLIT");
  assert.equal(consensus.code, "2-1");
  assert.equal(consensus.majorityVerdict, "CAUTION");
  assert.equal(consensus.dissenters.length, 1);
  assert.equal(consensus.dissenters[0].providerId, "anthropic");
  assert.equal(consensus.dissenters[0].direction, "STRICTER");
  assert.equal(consensus.blindSpots[0].signalType, "SOLE_CATCH");
  assert.equal(consensus.blindSpots[0].category, "SECURITY");
  assert.deepEqual(consensus.blindSpots[0].missedBy, ["OpenAI", "Google Gemini"]);
  assert.equal(consensus.blindSpots[1].signalType, "SHARED");
});

test("15. buildDecisionExports generates valid ADR Markdown, Slack Summary, and Jira Ticket formats", () => {
  const models = buildOfflineReplay({
    templateId: "release",
    title: "Release v4.12.0",
    prompt: WORK_TEMPLATES[2].defaultPrompt,
    posture: "balanced",
    modelsConfig: [
      { providerId: "openai", providerName: "OpenAI", accent: "#2563EB", model: "gpt-5.4-nano" },
      { providerId: "gemini", providerName: "Google Gemini", accent: "#059669", model: "gemini-3.5-flash-lite" },
      { providerId: "anthropic", providerName: "Anthropic", accent: "#D97706", model: "claude-haiku-5-5" },
    ],
  });
  const consensus = analyzeConsensus(models);
  const exportsBundle = buildDecisionExports({
    title: "Release v4.12.0",
    templateLabel: "PR / Release Go-No-Go Gate",
    posture: "balanced",
    modeLabel: "NETLIFY AI GATEWAY · LIVE 3-MODEL CONSENSUS",
    createdAt: "2026-12-08T08:05:00.000Z",
    models,
    consensus,
  });

  assert.ok(exportsBundle.adrMarkdown.includes("# ADR: Release v4.12.0"));
  assert.ok(exportsBundle.adrMarkdown.includes("| Provider & Model | Verdict |"));
  assert.ok(exportsBundle.slackSummary.includes("*COUNCILGRID DECISION // Release v4.12.0*"));
  assert.ok(exportsBundle.jiraMarkdown.includes("h2. Decision Record: Release v4.12.0"));
});

// ============================================================================
// 6. Rate Limiter, Input Sanitization & Offline Replay Coverage
// ============================================================================

test("16. SlidingWindowRateLimiter blocks excess requests per IP and resets cleanly after window", () => {
  const limiter = new SlidingWindowRateLimiter({ maxRequests: 2, windowMs: 10000 });
  const t0 = 1_000_000;
  assert.equal(limiter.check("10.0.0.1", t0).allowed, true);
  assert.equal(limiter.check("10.0.0.1", t0 + 1000).allowed, true);
  const blocked = limiter.check("10.0.0.1", t0 + 2000);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.remaining, 0);
  assert.ok(blocked.retryAfterSec >= 8);

  // Separate IP still allowed
  assert.equal(limiter.check("10.0.0.2", t0 + 2000).allowed, true);

  // Original IP unlocks once window passes
  assert.equal(limiter.check("10.0.0.1", t0 + 11000).allowed, true);
});

test("17. validateCouncilInput sanitizes control chars, enforces min length, and caps prompt at 1800 chars", () => {
  assert.equal(sanitizeText("hello\u0000\u0007world", 50), "helloworld");

  const tooShort = validateCouncilInput({ templateId: "incident", prompt: "too short" });
  assert.equal(tooShort.ok, false);

  const longPrompt = "A".repeat(2200);
  const capped = validateCouncilInput({
    templateId: "rfc",
    posture: "strict",
    title: "RFC\u0000 Test",
    prompt: longPrompt,
  });
  assert.equal(capped.ok, true);
  assert.equal(capped.value.prompt.length, 1800);
  assert.equal(capped.value.truncated, true);
  assert.equal(capped.value.title, "RFC Test");
});

test("18. All 4 work templates and custom prompts produce valid 3-model offline replays locally", () => {
  const cfgs = [
    { providerId: "openai", providerName: "OpenAI", accent: "#2563EB", model: "gpt-5.4-nano" },
    { providerId: "gemini", providerName: "Google Gemini", accent: "#059669", model: "gemini-3.5-flash-lite" },
    { providerId: "anthropic", providerName: "Anthropic", accent: "#D97706", model: "claude-haiku-5-5" },
  ];
  assert.equal(WORK_TEMPLATES.length, 4);

  for (const tpl of WORK_TEMPLATES) {
    const models = buildOfflineReplay({
      templateId: tpl.id,
      title: tpl.defaultTitle,
      prompt: tpl.defaultPrompt,
      posture: "balanced",
      modelsConfig: cfgs,
    });
    assert.equal(models.length, 3);
    const c = analyzeConsensus(models);
    assert.equal(c.quorum.active, 3);
    assert.ok(c.blindSpots.length >= 1);
  }

  // Custom security + DB prompt adapts dynamically
  const customModels = buildOfflineReplay({
    templateId: "release",
    title: "Custom Auth Token Migration",
    prompt: "Migrating production OAuth JWT signing keys with Postgres migration lock risk before Friday audit.",
    posture: "strict",
    modelsConfig: cfgs,
  });
  assert.equal(customModels[2].analysis.verdict, "BLOCK");
  assert.equal(customModels[2].analysis.uniqueRisk.category, "SECURITY");
});

// ============================================================================
// 7. HTTP Handler Validation & Full End-to-End Local Server Integration
// ============================================================================

test("19. Council handler rejects invalid methods (405), malformed JSON (400), and rate limits (429)", async () => {
  const limiter = new SlidingWindowRateLimiter({ maxRequests: 2, windowMs: 60000 });
  const handler = createCouncilHandler({ env: {}, rateLimiter: limiter });

  const getRes = await handler(new Request("http://localhost/api/council", { method: "GET" }));
  assert.equal(getRes.status, 405);

  const badJsonRes = await handler(
    new Request("http://localhost/api/council", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-forwarded-for": "198.51.100.7" },
      body: "{bad-json",
    })
  );
  assert.equal(badJsonRes.status, 400);

  const okRes = await handler(
    new Request("http://localhost/api/council", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-forwarded-for": "198.51.100.7" },
      body: JSON.stringify({
        templateId: "incident",
        title: "Pool Spike",
        prompt: WORK_TEMPLATES[0].defaultPrompt,
      }),
    })
  );
  assert.equal(okRes.status, 200);

  const rateLimitedRes = await handler(
    new Request("http://localhost/api/council", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-forwarded-for": "198.51.100.7" },
      body: JSON.stringify({
        templateId: "incident",
        title: "Pool Spike 2",
        prompt: WORK_TEMPLATES[0].defaultPrompt,
      }),
    })
  );
  assert.equal(rateLimitedRes.status, 429);
  assert.ok(Number(rateLimitedRes.headers.get("Retry-After")) >= 1);
});

test("20. Gateway status handler returns full telemetry schema and rejects POST (405)", async () => {
  const handler = createGatewayStatusHandler({ env: {} });
  const postRes = await handler(new Request("http://localhost/api/gateway-status", { method: "POST" }));
  assert.equal(postRes.status, 405);

  const getRes = await handler(new Request("http://localhost/api/gateway-status", { method: "GET" }));
  assert.equal(getRes.status, 200);
  assert.equal(getRes.headers.get("X-Content-Type-Options"), "nosniff");
  const body = await getRes.json();
  assert.equal(body.service, "CouncilGrid");
  assert.equal(body.providers.length, 3);
  assert.equal(body.templates.length, 4);
});

test("21. End-to-end local HTTP server mounts dist/ static assets and both API endpoints with security headers", async () => {
  const srv = await startLocalServer({ port: 0, env: {} });
  try {
    const htmlRes = await fetch(`${srv.url}/`);
    assert.equal(htmlRes.status, 200);
    assert.equal(htmlRes.headers.get("x-frame-options"), "DENY");
    assert.ok(htmlRes.headers.get("content-security-policy")?.includes("default-src 'self'"));
    const html = await htmlRes.text();
    assert.ok(html.includes("COUNCILGRID"));

    const statusRes = await fetch(`${srv.url}/api/gateway-status`);
    assert.equal(statusRes.status, 200);
    const statusJson = await statusRes.json();
    assert.equal(statusJson.mode, "local-preview");

    const councilRes = await fetch(`${srv.url}/api/council`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        templateId: "escalation",
        title: WORK_TEMPLATES[3].defaultTitle,
        prompt: WORK_TEMPLATES[3].defaultPrompt,
        posture: "balanced",
      }),
    });
    assert.equal(councilRes.status, 200);
    assert.equal(councilRes.headers.get("x-councilgrid-mode"), "local-preview");
    const councilJson = await councilRes.json();
    assert.equal(councilJson.models.length, 3);
    assert.equal(councilJson.consensus.status, "SPLIT");
    assert.ok(councilJson.exports.adrMarkdown.includes("# ADR: Acme Logistics"));

    const notFound = await fetch(`${srv.url}/does-not-exist.txt`);
    assert.equal(notFound.status, 404);
  } finally {
    await srv.close();
  }
});

test("22. Live gateway automatically falls back to verified secondary model alias on HTTP 404 model_not_found", async () => {
  const seenModels = [];
  const mockFetch = async (url, init) => {
    const body = JSON.parse(init.body);
    seenModels.push(body.model);
    if (body.model === "gpt-5.4-nano") {
      return new Response(JSON.stringify({ error: { message: "Model gpt-5.4-nano not found" } }), { status: 404 });
    }
    return makeJsonResponse({
      choices: [{ message: { content: JSON.stringify(sampleAnalysisPayload({ verdict: "CAUTION", actionLabel: "HOLD" })) } }],
    });
  };

  const results = await runLiveGatewayCouncil({
    templateId: "release",
    title: "Fallback Model Test",
    prompt: "Testing automatic fallback from primary model alias to secondary official Netlify AI Gateway model.",
    posture: "balanced",
    env: {
      OPENAI_BASE_URL: "https://gw.netlify.test/openai/v1",
      OPENAI_API_KEY: "tok",
    },
    fetchImpl: mockFetch,
  });

  assert.deepEqual(seenModels, ["gpt-5.4-nano", "gpt-5-nano"]);
  assert.equal(results[0].status, "ok");
  assert.equal(results[0].model, "gpt-5-nano");
});
