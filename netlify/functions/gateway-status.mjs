import { jsonResponse } from "../../server/lib/http.mjs";
import { inspectGatewayEnv, telemetryState } from "../../server/lib/gateway.mjs";
import { WORK_TEMPLATES } from "../../server/lib/templates.mjs";

export function createGatewayStatusHandler({ env = process.env } = {}) {
  return async function handleGatewayStatus(req) {
    if (req.method === "OPTIONS") {
      return new Response(null, { status: 204 });
    }
    if (req.method !== "GET") {
      return jsonResponse({ error: "Method not allowed. Use GET /api/gateway-status." }, 405, {
        Allow: "GET, OPTIONS",
      });
    }

    const gateway = inspectGatewayEnv(env);

    return jsonResponse(
      {
        service: "CouncilGrid",
        version: "1.0.0",
        timestamp: new Date().toISOString(),
        ...gateway,
        telemetry: {
          ...telemetryState,
        },
        templates: WORK_TEMPLATES.map((t) => ({
          id: t.id,
          code: t.code,
          shortLabel: t.shortLabel,
          label: t.label,
          description: t.description,
          actionChoices: t.actionChoices,
          defaultTitle: t.defaultTitle,
          defaultPrompt: t.defaultPrompt,
        })),
      },
      200,
      {
        "X-CouncilGrid-Mode": gateway.mode,
        "X-CouncilGrid-Providers-Active": `${gateway.activeProviderCount}/${gateway.totalProviders}`,
      }
    );
  };
}

export default createGatewayStatusHandler();

export const config = {
  path: "/api/gateway-status",
};
