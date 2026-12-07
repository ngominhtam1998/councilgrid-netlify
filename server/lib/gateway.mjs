import { CREDIT_GUARD } from "./rate-limit.mjs";
import { getTemplateById } from "./templates.mjs";

const ALLOWED_VERDICTS = new Set(["APPROVE", "CAUTION", "BLOCK"]);
const ALLOWED_SEVERITIES = new Set(["HIGH", "MEDIUM", "LOW"]);
const ALLOWED_CATEGORIES = new Set([
  "RELIABILITY",
  "DATA_INTEGRITY",
  "LATENCY",
  "SECURITY",
  "COST",
  "SLA_SCOPE",
  "ROLLBACK",
]);

export function getProviderConfigs(env = process.env) {
  return [
    {
      providerId: "openai",
      providerName: "OpenAI",
      accent: "#2563EB",
      model: env.COUNCIL_OPENAI_MODEL || "gpt-5.4-nano",
      fallbackModels: ["gpt-5-nano", "gpt-4o-mini"],
      envKeyVar: "OPENAI_API_KEY",
      envUrlVar: "OPENAI_BASE_URL",
      baseUrl: env.OPENAI_BASE_URL || "",
      apiKey: env.OPENAI_API_KEY || "",
    },
    {
      providerId: "gemini",
      providerName: "Google Gemini",
      accent: "#059669",
      model: env.COUNCIL_GEMINI_MODEL || "gemini-3.5-flash-lite",
      fallbackModels: ["gemini-flash-lite-latest", "gemini-3.8-flash"],
      envKeyVar: "GEMINI_API_KEY",
      envUrlVar: "GOOGLE_GEMINI_BASE_URL",
      baseUrl: env.GOOGLE_GEMINI_BASE_URL || "",
      apiKey: env.GEMINI_API_KEY || env.GOOGLE_API_KEY || "",
    },
    {
      providerId: "anthropic",
      providerName: "Anthropic",
      accent: "#D97706",
      model: env.COUNCIL_ANTHROPIC_MODEL || "claude-haiku-5-5",
      fallbackModels: ["claude-haiku-4-5", "claude-sonnet-5-5"],
      envKeyVar: "ANTHROPIC_API_KEY",
      envUrlVar: "ANTHROPIC_BASE_URL",
      baseUrl: env.ANTHROPIC_BASE_URL || "",
      apiKey: env.ANTHROPIC_API_KEY || "",
    },
  ];
}

/**
 * Redact an endpoint URL for safe public telemetry display (never exposes credentials/query).
 */
export function redactEndpointUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return null;
  try {
    const parsed = new URL(rawUrl);
    const segments = parsed.pathname.split("/").filter(Boolean).slice(0, 3);
    const suffix = segments.length ? `/${segments.join("/")}` : "";
    return `${parsed.protocol}//${parsed.host}${suffix}`;
  } catch {
    return "invalid-url";
  }
}

/**
 * Inspect Netlify AI Gateway environment variables without ever exposing secret tokens.
 */
export function inspectGatewayEnv(env = process.env) {
  const configs = getProviderConfigs(env);
  const explicitGatewayUrl = env.NETLIFY_AI_GATEWAY_URL || "";
  const explicitGatewayKey = env.NETLIFY_AI_GATEWAY_KEY || "";
  const explicitGatewayDetected = Boolean(explicitGatewayUrl && explicitGatewayKey);

  const providers = configs.map((cfg) => {
    const directConfigured = Boolean(cfg.baseUrl && cfg.apiKey);
    const fallbackOpenAI = cfg.providerId === "openai" && !directConfigured && explicitGatewayDetected;
    const configured = directConfigured || fallbackOpenAI;
    const effectiveUrl = directConfigured ? cfg.baseUrl : fallbackOpenAI ? explicitGatewayUrl : "";
    const isNetlifyManaged =
      configured &&
      (explicitGatewayDetected ||
        /netlify/i.test(effectiveUrl) ||
        Boolean(env.NETLIFY) ||
        Boolean(env.SITE_ID));

    return {
      providerId: cfg.providerId,
      providerName: cfg.providerName,
      accent: cfg.accent,
      model: cfg.model,
      envUrlVar: cfg.envUrlVar,
      envKeyVar: cfg.envKeyVar,
      configured,
      viaExplicitGatewayFallback: fallbackOpenAI,
      zeroKeyManaged: isNetlifyManaged,
      endpointPreview: redactEndpointUrl(effectiveUrl),
    };
  });

  const activeProviderCount = providers.filter((p) => p.configured).length;
  const liveReady = activeProviderCount > 0;

  return {
    mode: liveReady ? "live-gateway" : "local-preview",
    modeLabel: liveReady
      ? "NETLIFY AI GATEWAY · LIVE 3-MODEL CONSENSUS"
      : "LOCAL PREVIEW · OFFLINE REPLAY",
    liveReady,
    activeProviderCount,
    totalProviders: providers.length,
    explicitGateway: {
      detected: explicitGatewayDetected,
      envUrlVar: "NETLIFY_AI_GATEWAY_URL",
      envKeyVar: "NETLIFY_AI_GATEWAY_KEY",
      endpointPreview: redactEndpointUrl(explicitGatewayUrl),
    },
    netlifyRuntime: {
      isNetlify: Boolean(env.NETLIFY || env.AWS_LAMBDA_FUNCTION_NAME || env.NETLIFY_LOCAL),
      context: env.CONTEXT || (liveReady ? "production" : "local"),
      region: env.AWS_REGION || "local",
    },
    creditGuard: {
      maxOutputTokensPerModel: CREDIT_GUARD.maxOutputTokensPerModel,
      maxPromptChars: CREDIT_GUARD.maxPromptChars,
      rateLimitMax: CREDIT_GUARD.rateLimitMax,
      rateLimitWindowSec: Math.round(CREDIT_GUARD.rateLimitWindowMs / 1000),
      userApiKeysRequired: 0,
    },
    providers,
  };
}

function stripTrailingSlash(url) {
  return String(url || "").replace(/\/+$/, "");
}

/**
 * Construct canonical REST endpoint paths matching official OpenAI, Gemini, and Anthropic SDKs.
 */
export function buildProviderEndpoint(providerId, baseUrl, model) {
  const clean = stripTrailingSlash(baseUrl);
  if (providerId === "openai") {
    if (clean.endsWith("/chat/completions")) return clean;
    if (clean.endsWith("/v1")) return `${clean}/chat/completions`;
    return `${clean}/v1/chat/completions`;
  }
  if (providerId === "gemini") {
    if (clean.endsWith(":generateContent")) return clean;
    if (clean.endsWith("/v1beta") || clean.endsWith("/v1")) {
      return `${clean}/models/${encodeURIComponent(model)}:generateContent`;
    }
    return `${clean}/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  }
  if (providerId === "anthropic") {
    if (clean.endsWith("/v1/messages")) return clean;
    if (clean.endsWith("/v1")) return `${clean}/messages`;
    return `${clean}/v1/messages`;
  }
  throw new Error(`Unsupported provider: ${providerId}`);
}

export function buildCouncilPrompts({ templateId, title, prompt, posture }) {
  const template = getTemplateById(templateId);
  const postureInstruction =
    posture === "strict"
      ? "Risk Posture: STRICT PRODUCTION — weight reliability, data integrity, security, and verified rollback heavily; prefer HOLD/BLOCK when uncertain."
      : posture === "velocity"
      ? "Risk Posture: VELOCITY FIRST — favor reversible fast mitigations, progressive canaries, and pragmatic delivery unless a hard invariant breaks."
      : "Risk Posture: BALANCED — weigh engineering risk, blast radius, and execution speed pragmatically.";

  const systemPrompt = [
    `You are an independent senior staff engineer serving on a 3-model technical decision council (CouncilGrid).`,
    `Workflow: ${template.label}. ${template.systemLens}`,
    postureInstruction,
    `Allowed actionLabel values for this workflow: ${template.actionChoices.join(", ")}.`,
    `Return ONLY a single valid JSON object (no markdown fences, no commentary) with EXACTLY this shape:`,
    `{"verdict":"APPROVE"|"CAUTION"|"BLOCK","actionLabel":"<one allowed action>","confidence":0-100,"headline":"<=110 char verdict","arguments":["arg1","arg2","arg3"],"uniqueRisk":{"title":"<=110 char non-obvious blind spot","severity":"HIGH"|"MEDIUM"|"LOW","category":"RELIABILITY"|"DATA_INTEGRITY"|"LATENCY"|"SECURITY"|"COST"|"SLA_SCOPE"|"ROLLBACK","mitigation":"<=120 char concrete mitigation"},"nextStep":"<=110 char immediate action"}`,
  ].join("\n");

  const userPrompt = [
    `DECISION TITLE: ${title}`,
    `WORKFLOW: ${template.label}`,
    `ENGINEERING CONTEXT:`,
    prompt,
  ].join("\n");

  return { systemPrompt, userPrompt, template };
}

/**
 * Robustly extract a JSON object from model text (handles raw JSON or fenced markdown).
 */
export function extractJsonObject(rawText) {
  if (typeof rawText !== "string" || !rawText.trim()) {
    throw new Error("Empty model response");
  }
  const trimmed = rawText.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    // Strip markdown code fence if present
    const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenceMatch && fenceMatch[1]) {
      return JSON.parse(fenceMatch[1].trim());
    }
    // Extract outermost {...}
    const firstBrace = trimmed.indexOf("{");
    const lastBrace = trimmed.lastIndexOf("}");
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      return JSON.parse(trimmed.slice(firstBrace, lastBrace + 1));
    }
    throw new Error("Model response did not contain valid JSON");
  }
}

/**
 * Validate and normalize parsed model JSON into strict CouncilGrid schema.
 */
export function normalizeModelAnalysis(raw, template) {
  if (!raw || typeof raw !== "object") {
    throw new Error("Parsed model analysis is not an object");
  }

  const rawVerdict = String(raw.verdict || "").toUpperCase().trim();
  const verdict = ALLOWED_VERDICTS.has(rawVerdict) ? rawVerdict : "CAUTION";

  const fallbackAction =
    verdict === "APPROVE"
      ? template.actionChoices[0]
      : verdict === "BLOCK"
      ? template.actionChoices[2] || "BLOCK"
      : template.actionChoices[1] || "HOLD";

  const rawAction = String(raw.actionLabel || "").toUpperCase().trim();
  const actionLabel = template.actionChoices.includes(rawAction) ? rawAction : fallbackAction;

  const numConf = Number(raw.confidence);
  const confidence = Number.isFinite(numConf) ? Math.max(5, Math.min(99, Math.round(numConf))) : 75;

  const headline = String(raw.headline || "Assessment completed; review structured risk details.").trim().slice(0, 140);

  const rawArgs = Array.isArray(raw.arguments) ? raw.arguments : [];
  const args = rawArgs
    .map((item) => String(item || "").trim())
    .filter(Boolean)
    .slice(0, 3)
    .map((item) => item.slice(0, 200));

  while (args.length < 3) {
    args.push("Verify production telemetry and rollback readiness before finalizing.");
  }

  const ur = raw.uniqueRisk && typeof raw.uniqueRisk === "object" ? raw.uniqueRisk : {};
  const rawSeverity = String(ur.severity || "MEDIUM").toUpperCase().trim();
  const rawCategory = String(ur.category || "RELIABILITY").toUpperCase().trim();

  const uniqueRisk = {
    title: String(ur.title || "Unverified failure mode under partial degradation").trim().slice(0, 140),
    severity: ALLOWED_SEVERITIES.has(rawSeverity) ? rawSeverity : "MEDIUM",
    category: ALLOWED_CATEGORIES.has(rawCategory) ? rawCategory : "RELIABILITY",
    mitigation: String(ur.mitigation || "Add explicit circuit-breaker and rollback check.").trim().slice(0, 160),
  };

  const nextStep = String(raw.nextStep || uniqueRisk.mitigation).trim().slice(0, 140);

  return {
    verdict,
    actionLabel,
    confidence,
    headline,
    arguments: args,
    uniqueRisk,
    nextStep,
  };
}

export async function callOpenAIProvider({ baseUrl, apiKey, model, systemPrompt, userPrompt, maxTokens, timeoutMs, fetchImpl = fetch }) {
  const endpoint = buildProviderEndpoint("openai", baseUrl, model);
  const headers = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${apiKey}`,
  };

  const makeBody = (useMaxTokensField) => {
    const body = {
      model,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
      response_format: { type: "json_object" },
    };
    if (useMaxTokensField) {
      body.max_tokens = maxTokens;
    } else {
      body.max_completion_tokens = maxTokens;
    }
    return JSON.stringify(body);
  };

  let res = await fetchImpl(endpoint, {
    method: "POST",
    headers,
    body: makeBody(false),
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (res.status === 400) {
    const errText = await res.text();
    if (/max_completion_tokens/i.test(errText)) {
      res = await fetchImpl(endpoint, {
        method: "POST",
        headers,
        body: makeBody(true),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } else {
      throw new Error(`OpenAI HTTP 400: ${errText.slice(0, 180)}`);
    }
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`OpenAI HTTP ${res.status}: ${errText.slice(0, 160)}`);
  }

  const data = await res.json();
  const content = data?.choices?.[0]?.message?.content;
  return {
    rawText: typeof content === "string" ? content : "",
    usage: {
      inputTokens: data?.usage?.prompt_tokens ?? null,
      outputTokens: data?.usage?.completion_tokens ?? null,
    },
    httpStatus: res.status,
  };
}

export async function callGeminiProvider({ baseUrl, apiKey, model, systemPrompt, userPrompt, maxTokens, timeoutMs, fetchImpl = fetch }) {
  const endpoint = buildProviderEndpoint("gemini", baseUrl, model);
  const res = await fetchImpl(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": apiKey,
    },
    body: JSON.stringify({
      systemInstruction: {
        parts: [{ text: systemPrompt }],
      },
      contents: [
        {
          role: "user",
          parts: [{ text: userPrompt }],
        },
      ],
      generationConfig: {
        temperature: 0.2,
        maxOutputTokens: maxTokens,
        responseMimeType: "application/json",
      },
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Gemini HTTP ${res.status}: ${errText.slice(0, 160)}`);
  }

  const data = await res.json();
  const parts = data?.candidates?.[0]?.content?.parts || [];
  const text = parts.map((p) => p?.text || "").join("");
  return {
    rawText: text,
    usage: {
      inputTokens: data?.usageMetadata?.promptTokenCount ?? null,
      outputTokens: data?.usageMetadata?.candidatesTokenCount ?? null,
    },
    httpStatus: res.status,
  };
}

export async function callAnthropicProvider({ baseUrl, apiKey, model, systemPrompt, userPrompt, maxTokens, timeoutMs, fetchImpl = fetch }) {
  const endpoint = buildProviderEndpoint("anthropic", baseUrl, model);
  const res = await fetchImpl(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model,
      max_tokens: maxTokens,
      temperature: 0.2,
      system: systemPrompt,
      messages: [{ role: "user", content: userPrompt }],
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Anthropic HTTP ${res.status}: ${errText.slice(0, 160)}`);
  }

  const data = await res.json();
  const blocks = Array.isArray(data?.content) ? data.content : [];
  const text = blocks
    .filter((b) => b?.type === "text")
    .map((b) => b.text || "")
    .join("");
  return {
    rawText: text,
    usage: {
      inputTokens: data?.usage?.input_tokens ?? null,
      outputTokens: data?.usage?.output_tokens ?? null,
    },
    httpStatus: res.status,
  };
}

// In-memory rolling telemetry snapshot surfaced in GET /api/gateway-status
export const telemetryState = {
  totalRuns: 0,
  liveRuns: 0,
  localReplayRuns: 0,
  lastRunAt: null,
  lastWallClockMs: null,
  lastProviders: {},
};

/**
 * Execute all configured frontier providers in parallel via Netlify AI Gateway.
 * Resilient to partial provider outages (2/3 quorum still returns full consensus!).
 */
export async function runLiveGatewayCouncil({
  templateId,
  title,
  prompt,
  posture,
  env = process.env,
  fetchImpl = fetch,
}) {
  const configs = getProviderConfigs(env);
  const explicitGatewayUrl = env.NETLIFY_AI_GATEWAY_URL || "";
  const explicitGatewayKey = env.NETLIFY_AI_GATEWAY_KEY || "";
  const timeoutMs = Number(env.COUNCIL_PROVIDER_TIMEOUT_MS) || 22000;
  const maxTokens = Number(env.COUNCIL_MAX_OUTPUT_TOKENS) || CREDIT_GUARD.maxOutputTokensPerModel;
  const { systemPrompt, userPrompt, template } = buildCouncilPrompts({ templateId, title, prompt, posture });

  const tasks = configs.map(async (cfg) => {
    const effectiveUrl =
      cfg.baseUrl || (cfg.providerId === "openai" && explicitGatewayUrl ? explicitGatewayUrl : "");
    const effectiveKey =
      cfg.apiKey || (cfg.providerId === "openai" && explicitGatewayKey ? explicitGatewayKey : "");

    if (!effectiveUrl || !effectiveKey) {
      return {
        providerId: cfg.providerId,
        providerName: cfg.providerName,
        accent: cfg.accent,
        model: cfg.model,
        status: "unconfigured",
        mode: "live-gateway",
        latencyMs: 0,
        error: `${cfg.envUrlVar} / ${cfg.envKeyVar} not injected`,
        analysis: null,
      };
    }

    const started = Date.now();
    const candidates = [cfg.model, ...(cfg.fallbackModels || []).filter((m) => m !== cfg.model)];
    let lastErr = null;
    const caller =
      cfg.providerId === "openai"
        ? callOpenAIProvider
        : cfg.providerId === "gemini"
        ? callGeminiProvider
        : callAnthropicProvider;

    for (let ci = 0; ci < candidates.length; ci += 1) {
      const activeModel = candidates[ci];
      const elapsed = Date.now() - started;
      const remainingTimeout = Math.max(4000, timeoutMs - elapsed);
      try {
        const response = await caller({
          baseUrl: effectiveUrl,
          apiKey: effectiveKey,
          model: activeModel,
          systemPrompt,
          userPrompt,
          maxTokens,
          timeoutMs: remainingTimeout,
          fetchImpl,
        });

        const parsed = extractJsonObject(response.rawText);
        const analysis = normalizeModelAnalysis(parsed, template);
        const latencyMs = Math.max(1, Date.now() - started);

        return {
          providerId: cfg.providerId,
          providerName: cfg.providerName,
          accent: cfg.accent,
          model: activeModel,
          status: "ok",
          mode: "live-gateway",
          latencyMs,
          httpStatus: response.httpStatus,
          usage: response.usage,
          analysis,
        };
      } catch (err) {
        lastErr = err;
        const msg = err?.message || "";
        const isModelMissing = /HTTP (400|404)/i.test(msg) && /model|not found|unsupported|does not exist/i.test(msg);
        if (!isModelMissing || ci === candidates.length - 1 || Date.now() - started >= timeoutMs - 3500) {
          break;
        }
      }
    }

    const latencyMs = Math.max(1, Date.now() - started);
    const msg =
      lastErr?.name === "TimeoutError"
        ? `Timed out after ${timeoutMs}ms`
        : lastErr?.message || "Provider request failed";
    return {
      providerId: cfg.providerId,
      providerName: cfg.providerName,
      accent: cfg.accent,
      model: cfg.model,
      status: "error",
      mode: "live-gateway",
      latencyMs,
      error: msg,
      analysis: null,
    };
  });

  const settled = await Promise.all(tasks);
  return settled;
}
