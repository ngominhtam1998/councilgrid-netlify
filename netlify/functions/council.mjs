import { jsonResponse, extractClientIp } from "../../server/lib/http.mjs";
import { defaultRateLimiter, validateCouncilInput } from "../../server/lib/rate-limit.mjs";
import { getTemplateById, buildOfflineReplay } from "../../server/lib/templates.mjs";
import { analyzeConsensus, buildDecisionExports } from "../../server/lib/consensus.mjs";
import {
  getProviderConfigs,
  inspectGatewayEnv,
  runLiveGatewayCouncil,
  telemetryState,
} from "../../server/lib/gateway.mjs";

export function createCouncilHandler({
  env = process.env,
  fetchImpl = fetch,
  rateLimiter = defaultRateLimiter,
} = {}) {
  return async function handleCouncil(req, context) {
    if (req.method === "OPTIONS") {
      return new Response(null, { status: 204 });
    }
    if (req.method !== "POST") {
      return jsonResponse({ error: "Method not allowed. Use POST /api/council." }, 405, {
        Allow: "POST, OPTIONS",
      });
    }

    const clientIp = extractClientIp(req, context);
    const rate = rateLimiter.check(clientIp);
    const rateHeaders = {
      "X-RateLimit-Limit": String(rate.limit),
      "X-RateLimit-Remaining": String(rate.remaining),
    };

    if (!rate.allowed) {
      return jsonResponse(
        {
          error: `Rate limit reached (${rate.limit} council runs per window) to protect shared Netlify AI Gateway credits. Retry in ${rate.retryAfterSec}s.`,
          retryAfterSec: rate.retryAfterSec,
        },
        429,
        {
          ...rateHeaders,
          "Retry-After": String(rate.retryAfterSec),
        }
      );
    }

    let rawBody;
    try {
      rawBody = await req.json();
    } catch {
      return jsonResponse({ error: "Malformed JSON request body." }, 400, rateHeaders);
    }

    const validation = validateCouncilInput(rawBody);
    if (!validation.ok) {
      return jsonResponse({ error: validation.error }, 400, rateHeaders);
    }

    const { templateId, posture, title, prompt, truncated } = validation.value;
    const template = getTemplateById(templateId);
    const gateway = inspectGatewayEnv(env);
    const createdAt = new Date().toISOString();
    const wallStart = Date.now();

    let models;
    let mode;
    let modeLabel;

    if (gateway.liveReady) {
      mode = "live-gateway";
      modeLabel = gateway.modeLabel;
      models = await runLiveGatewayCouncil({
        templateId,
        title,
        prompt,
        posture,
        env,
        fetchImpl,
      });
    } else {
      mode = "local-preview";
      modeLabel = gateway.modeLabel;
      models = buildOfflineReplay({
        templateId,
        title,
        prompt,
        posture,
        modelsConfig: getProviderConfigs(env),
      });
    }

    const measuredWallMs = Math.max(1, Date.now() - wallStart);
    const wallClockMs =
      mode === "live-gateway"
        ? measuredWallMs
        : Math.max(measuredWallMs, ...models.map((m) => Number(m.latencyMs) || 0));
    const consensus = analyzeConsensus(models);

    // Update rolling telemetry snapshot
    telemetryState.totalRuns += 1;
    if (mode === "live-gateway") telemetryState.liveRuns += 1;
    else telemetryState.localReplayRuns += 1;
    telemetryState.lastRunAt = createdAt;
    telemetryState.lastWallClockMs = wallClockMs;
    for (const m of models) {
      telemetryState.lastProviders[m.providerId] = {
        status: m.status,
        model: m.model,
        latencyMs: m.latencyMs,
        httpStatus: m.httpStatus ?? null,
        error: m.error || null,
        updatedAt: createdAt,
      };
    }

    const telemetryHeaders = {
      ...rateHeaders,
      "X-CouncilGrid-Mode": mode,
      "X-CouncilGrid-Gateway": gateway.liveReady ? "netlify-ai-gateway" : "offline-replay",
      "X-CouncilGrid-Providers-Active": `${consensus.quorum.active}/${consensus.quorum.total}`,
      "X-CouncilGrid-Latency-Ms": String(wallClockMs),
      "X-CouncilGrid-Consensus": consensus.status,
    };

    if (mode === "live-gateway" && consensus.quorum.active === 0) {
      return jsonResponse(
        {
          error: "All configured Netlify AI Gateway providers failed to respond in time.",
          mode,
          modeLabel,
          wallClockMs,
          models,
          consensus,
        },
        502,
        telemetryHeaders
      );
    }

    const exportsBundle = buildDecisionExports({
      title,
      templateLabel: template.label,
      posture,
      modeLabel,
      createdAt,
      models,
      consensus,
    });

    return jsonResponse(
      {
        id: `cg-${Date.now().toString(36)}`,
        createdAt,
        mode,
        modeLabel,
        wallClockMs,
        input: {
          templateId: template.id,
          templateCode: template.code,
          templateLabel: template.label,
          posture,
          title,
          prompt,
          truncated,
        },
        models,
        consensus,
        exports: exportsBundle,
        gateway: {
          liveReady: gateway.liveReady,
          activeProviderCount: gateway.activeProviderCount,
          totalProviders: gateway.totalProviders,
          explicitGatewayDetected: gateway.explicitGateway.detected,
        },
      },
      200,
      telemetryHeaders
    );
  };
}

export default createCouncilHandler();

export const config = {
  path: "/api/council",
};
