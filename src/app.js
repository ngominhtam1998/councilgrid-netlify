import { renderExecutiveCardCanvas } from "./card-export.js";

const HISTORY_KEY = "councilgrid_history_v1";
const MAX_HISTORY = 6;

const FALLBACK_TEMPLATES = [
  {
    id: "incident",
    code: "01",
    shortLabel: "Incident Triage",
    label: "Production Incident Triage",
    defaultTitle: "Checkout p99 Latency Spike Post-v2.48.3",
    defaultPrompt:
      "Alert Sev-2: Checkout p99 latency jumped from 140ms to 4,820ms 14 minutes after deploying v2.48.3 (Redis read-replica failover + Stripe webhook retry concurrency increased from 8 to 32). Error rate 3.4% on POST /api/orders/confirm. Postgres primary CPU at 91%, PgBouncer queue depth 180/200. About 1,400 orders/min in flight; Stripe webhook queue has 6,200 pending retries.",
  },
  {
    id: "rfc",
    code: "02",
    shortLabel: "RFC / Architecture",
    label: "Architecture / RFC Trade-off Review",
    defaultTitle: "RFC-042: Real-Time ClickHouse Billing Pipeline",
    defaultPrompt:
      "RFC-042 proposes replacing our nightly Snowflake billing rollup with Kafka -> ClickHouse materialized views + Edge API cache serving 18,000 B2B seats. Expected query p95 drops from 3.2s to 85ms. Team has 3 backend engineers (zero production ClickHouse ops experience), 6-week deadline before Q1 SOC2 enterprise audit, and 14-month backfill requirement with strict idempotent invoice totals.",
  },
  {
    id: "release",
    code: "03",
    shortLabel: "Release Gate",
    label: "PR / Release Go-No-Go Gate",
    defaultTitle: "Release v4.12.0: Stateless Ed25519 OAuth JWTs",
    defaultPrompt:
      "PR #1894 (Release v4.12.0) migrates OAuth session tokens from opaque Postgres lookup to stateless Ed25519 JWTs (15m TTL, JWKS rotation endpoint) and adds nullable tenant_region column with online backfill. Unit + integration tests 412/412 green. Staging soak ran 45 minutes at 5% prod replay traffic. Database rollback migration has not yet been tested against read-replicas; emergency token revocation currently relies on waiting for 15m TTL expiry.",
  },
  {
    id: "escalation",
    code: "04",
    shortLabel: "Customer Escalation",
    label: "Customer Escalation & Spec Clarity",
    defaultTitle: "Acme Logistics ($180k ARR) Friday Export Blocker",
    defaultPrompt:
      "Enterprise renewal escalation (Acme Logistics, $180k ARR, renewing in 9 days): Customer VP writes 'Export API must guarantee sub-second CSV downloads for 2M-row warehouse ledgers with custom ERP column mapping, HIPAA-grade immutable audit logs, and zero-downtime cutover by Friday 5pm.' No sample ERP schema, no concurrency ceiling, and no signed BAA exists on current contract tier.",
  },
];

// Zero-credit initial showcase snapshot shown before first click (prevents bot credit burn on page load!)
const INITIAL_SAMPLE_DECISION = {
  id: "sample-briefing",
  isSamplePreview: true,
  createdAt: new Date().toISOString(),
  mode: "local-preview",
  modeLabel: "READY · SAMPLE BRIEFING",
  wallClockMs: 785,
  input: {
    templateId: "incident",
    templateCode: "01",
    templateLabel: "Production Incident Triage",
    posture: "balanced",
    title: "Checkout p99 Latency Spike Post-v2.48.3",
    prompt: FALLBACK_TEMPLATES[0].defaultPrompt,
  },
  models: [
    {
      providerId: "openai",
      providerName: "OpenAI",
      accent: "#2563EB",
      model: "gpt-5.4-nano",
      status: "ok",
      latencyMs: 642,
      analysis: {
        verdict: "BLOCK",
        actionLabel: "ROLLBACK",
        confidence: 89,
        headline: "Clamp webhook concurrency immediately and roll back v2.48.3 to clear PgBouncer starvation.",
        arguments: [
          "Raising Stripe webhook concurrency 4x (8 -> 32) directly correlates with PgBouncer saturation (180/200) and 91% primary CPU.",
          "Checkout p99 at 4,820ms threatens 1,400 orders/min; isolating background workers restores synchronous checkout headroom fastest.",
          "Redis read-replica failover adds cache miss amplification onto Postgres primary right as retry storms peak.",
        ],
        uniqueRisk: {
          title: "PgBouncer saturation cascades into checkout payment timeouts",
          severity: "HIGH",
          category: "LATENCY",
          mitigation: "Throttle webhook consumer concurrency back to 4–8 before restarting checkout pods.",
        },
        nextStep: "Scale Stripe webhook workers down to concurrency=4 and initiate v2.48.3 rollback.",
      },
    },
    {
      providerId: "gemini",
      providerName: "Google Gemini",
      accent: "#059669",
      model: "gemini-3.5-flash-lite",
      status: "ok",
      latencyMs: 498,
      analysis: {
        verdict: "CAUTION",
        actionLabel: "MITIGATE",
        confidence: 84,
        headline: "Throttle webhook workers first; raw rollback risks duplicate Stripe charge replays during reconnect.",
        arguments: [
          "The 6,200 pending Stripe retries will immediately redeliver if pods terminate mid-ack without draining in-flight locks.",
          "Dropping webhook concurrency via runtime flag relieves Postgres CPU within 60 seconds without churning Redis failover topology.",
          "Verify whether v2.48.3 changed idempotency-key schema or Redis TTL before reverting binaries.",
        ],
        uniqueRisk: {
          title: "Ungraceful rollback drops in-flight Stripe idempotency locks, causing duplicate webhook processing",
          severity: "HIGH",
          category: "DATA_INTEGRITY",
          mitigation: "Pause Stripe webhook ingestion and drain active transactions for 30s prior to binary rollback.",
        },
        nextStep: "Pause webhook queue workers, confirm idempotency table writes are durable, then rollback.",
      },
    },
    {
      providerId: "anthropic",
      providerName: "Anthropic",
      accent: "#D97706",
      model: "claude-haiku-5-5",
      status: "ok",
      latencyMs: 785,
      analysis: {
        verdict: "BLOCK",
        actionLabel: "ROLLBACK",
        confidence: 91,
        headline: "Halt v2.48.3 immediately; combined Redis failover plus 4x webhook fan-in creates a retry feedback loop.",
        arguments: [
          "91% primary CPU plus 180/200 pool queue means any slow query triggers checkout timeouts, generating even more client retries.",
          "Two coupled changes shipped in one release prevent safe live hotfix diagnosis under active revenue degradation.",
          "Protecting revenue path (/api/orders/confirm) takes absolute precedence over clearing the async webhook backlog.",
        ],
        uniqueRisk: {
          title: "Client checkout retries amplify load into a non-recoverable thundering herd",
          severity: "HIGH",
          category: "RELIABILITY",
          mitigation: "Enable shed-load circuit breaker on webhook consumers and restore v2.48.2 baseline.",
        },
        nextStep: "Declare Sev-2 mitigation: isolate webhook queue, rollback v2.48.3, verify p99 < 300ms.",
      },
    },
  ],
  consensus: {
    status: "SPLIT",
    code: "2-1",
    label: "SPLIT 2–1 · BLOCK vs CAUTION",
    majorityVerdict: "BLOCK",
    consensusScore: 64,
    averageConfidence: 88,
    quorum: { active: 3, total: 3, degradedProviders: [] },
    voteCounts: { APPROVE: 0, CAUTION: 1, BLOCK: 2 },
    dissenters: [{ providerId: "gemini", providerName: "Google Gemini", verdict: "CAUTION", direction: "MORE_PERMISSIVE" }],
    blindSpots: [
      {
        id: "risk-2",
        title: "Ungraceful rollback drops in-flight Stripe idempotency locks, causing duplicate webhook processing",
        category: "DATA_INTEGRITY",
        severity: "HIGH",
        mitigation: "Pause Stripe webhook ingestion and drain active transactions for 30s prior to binary rollback.",
        signalType: "SOLE_CATCH",
        signalLabel: "SOLE CATCH (1/3)",
        caughtBy: [{ providerId: "gemini", providerName: "Google Gemini", model: "gemini-3.5-flash-lite" }],
        missedBy: ["OpenAI", "Anthropic"],
      },
      {
        id: "risk-1",
        title: "PgBouncer saturation cascades into checkout payment timeouts",
        category: "LATENCY",
        severity: "HIGH",
        mitigation: "Throttle webhook consumer concurrency back to 4–8 before restarting checkout pods.",
        signalType: "SOLE_CATCH",
        signalLabel: "SOLE CATCH (1/3)",
        caughtBy: [{ providerId: "openai", providerName: "OpenAI", model: "gpt-5.4-nano" }],
        missedBy: ["Google Gemini", "Anthropic"],
      },
      {
        id: "risk-3",
        title: "Client checkout retries amplify load into a non-recoverable thundering herd",
        category: "RELIABILITY",
        severity: "HIGH",
        mitigation: "Enable shed-load circuit breaker on webhook consumers and restore v2.48.2 baseline.",
        signalType: "SOLE_CATCH",
        signalLabel: "SOLE CATCH (1/3)",
        caughtBy: [{ providerId: "anthropic", providerName: "Anthropic", model: "claude-haiku-5-5" }],
        missedBy: ["OpenAI", "Google Gemini"],
      },
    ],
    soleCatchCount: 3,
    recommendedAction:
      "Resolve 3 sole-catch blind spots before finalizing — pause Stripe webhook ingestion for 30s, then rollback v2.48.3 and verify checkout p99 < 300ms.",
  },
  exports: {
    adrMarkdown: `# ADR: Checkout p99 Latency Spike Post-v2.48.3\n\n- **Workflow:** Production Incident Triage · **Risk Posture:** BALANCED\n- **Council Consensus:** SPLIT 2–1 · BLOCK vs CAUTION (64% alignment · Quorum 3/3)\n- **Routing:** Click "Run 3-Model Council" to execute live parallel Netlify AI Gateway routing\n\n## 1. Multi-Model Verdict Matrix\n\n| Provider & Model | Verdict | Confidence | Latency | Executive Assessment |\n|---|---|---:|---:|---|\n| OpenAI (\`gpt-5.4-nano\`) | **BLOCK** (ROLLBACK) | 89% | 642ms | Clamp webhook concurrency immediately and roll back v2.48.3 to clear PgBouncer starvation. |\n| Google Gemini (\`gemini-3.5-flash-lite\`) | **CAUTION** (MITIGATE) | 84% | 498ms | Throttle webhook workers first; raw rollback risks duplicate Stripe charge replays during reconnect. |\n| Anthropic (\`claude-haiku-5-5\`) | **BLOCK** (ROLLBACK) | 91% | 785ms | Halt v2.48.3 immediately; combined Redis failover plus 4x webhook fan-in creates a retry feedback loop. |\n\n## 2. Top Sole-Catch Blind Spot\n\n- **[SOLE CATCH (1/3) · HIGH · DATA_INTEGRITY]** Ungraceful rollback drops in-flight Stripe idempotency locks *(flagged by Google Gemini)*\n  - **Mitigation:** Pause Stripe webhook ingestion and drain active transactions for 30s prior to binary rollback.`,
    slackSummary: `*COUNCILGRID DECISION // Checkout p99 Latency Spike Post-v2.48.3*\n• *Consensus:* \`SPLIT 2–1 · BLOCK vs CAUTION\` (64% alignment · 3/3 models)\n• *OpenAI* (\`gpt-5.4-nano\`, 642ms): *[BLOCK / ROLLBACK]* Clamp webhook concurrency and rollback v2.48.3.\n• *Google Gemini* (\`gemini-3.5-flash-lite\`, 498ms): *[CAUTION / MITIGATE]* Drain Stripe idempotency locks before rollback.\n• *Anthropic* (\`claude-haiku-5-5\`, 785ms): *[BLOCK / ROLLBACK]* Break retry feedback loop immediately.\n• *Top Blind Spot (SOLE CATCH):* Ungraceful rollback drops Stripe idempotency locks -> _Pause webhook ingestion for 30s first._`,
    jiraMarkdown: `h2. Decision Record: Checkout p99 Latency Spike Post-v2.48.3\n*Consensus:* SPLIT 2–1 · BLOCK vs CAUTION (64%)\n\nh3. Risk Mitigation Checklist\n* [ ] [SOLE CATCH | HIGH] Pause Stripe webhook ingestion 30s before binary rollback\n* [ ] [SOLE CATCH | HIGH] Clamp webhook consumer concurrency to 4–8\n* [ ] [SOLE CATCH | HIGH] Enable shed-load breaker & restore v2.48.2 baseline`,
  },
};

const state = {
  templates: FALLBACK_TEMPLATES,
  activeTemplateId: "incident",
  posture: "balanced",
  activeExportTab: "adrMarkdown",
  gatewayStatus: null,
  currentDecision: INITIAL_SAMPLE_DECISION,
  history: [],
  isRunning: false,
};

// DOM References
const els = {
  gatewayStatusBadge: document.getElementById("gatewayStatusBadge"),
  gatewayStatusText: document.getElementById("gatewayStatusText"),
  providerCountPill: document.getElementById("providerCountPill"),
  openTelemetryBtn: document.getElementById("openTelemetryBtn"),
  templateGrid: document.getElementById("templateGrid"),
  councilForm: document.getElementById("councilForm"),
  decisionTitle: document.getElementById("decisionTitle"),
  decisionPrompt: document.getElementById("decisionPrompt"),
  charCounter: document.getElementById("charCounter"),
  formError: document.getElementById("formError"),
  runCouncilBtn: document.getElementById("runCouncilBtn"),
  runCouncilLabel: document.getElementById("runCouncilLabel"),
  resetSampleBtn: document.getElementById("resetSampleBtn"),
  modeFootNote: document.getElementById("modeFootNote"),
  historyCount: document.getElementById("historyCount"),
  historyList: document.getElementById("historyList"),

  runStateBadge: document.getElementById("runStateBadge"),
  consensusVerdictChip: document.getElementById("consensusVerdictChip"),
  activeDecisionTitle: document.getElementById("activeDecisionTitle"),
  consensusScoreValue: document.getElementById("consensusScoreValue"),
  consensusMeterBar: document.getElementById("consensusMeterBar"),
  consensusMeterFill: document.getElementById("consensusMeterFill"),
  quorumValue: document.getElementById("quorumValue"),
  soleCatchValue: document.getElementById("soleCatchValue"),
  latencyValue: document.getElementById("latencyValue"),
  routeValue: document.getElementById("routeValue"),
  recommendedActionText: document.getElementById("recommendedActionText"),
  modelsGrid: document.getElementById("modelsGrid"),
  blindSpotSummaryTag: document.getElementById("blindSpotSummaryTag"),
  blindSpotList: document.getElementById("blindSpotList"),
  exportPreview: document.getElementById("exportPreview"),
  exportFormatHint: document.getElementById("exportFormatHint"),
  copyRecordBtn: document.getElementById("copyRecordBtn"),
  quickCopyAdrBtn: document.getElementById("quickCopyAdrBtn"),
  exportCardBtn: document.getElementById("exportCardBtn"),

  telemetryBackdrop: document.getElementById("telemetryBackdrop"),
  telemetryDrawer: document.getElementById("telemetryDrawer"),
  telemetryDrawerBody: document.getElementById("telemetryDrawerBody"),
  closeTelemetryBtn: document.getElementById("closeTelemetryBtn"),

  cardModalBackdrop: document.getElementById("cardModalBackdrop"),
  decisionCardCanvas: document.getElementById("decisionCardCanvas"),
  closeCardModalBtn: document.getElementById("closeCardModalBtn"),
  closeCardModalBtn2: document.getElementById("closeCardModalBtn2"),
  downloadCardPngBtn: document.getElementById("downloadCardPngBtn"),
};

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function loadHistory() {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    state.history = Array.isArray(parsed) ? parsed.slice(0, MAX_HISTORY) : [];
  } catch {
    state.history = [];
  }
}

function saveHistory(decision) {
  const entry = {
    ...decision,
    isSamplePreview: false,
  };
  state.history = [entry, ...state.history.filter((h) => h.id !== entry.id)].slice(0, MAX_HISTORY);
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(state.history));
  } catch {
    // Ignore storage quota errors cleanly
  }
  renderHistory();
}

function updateCharCounter() {
  const len = els.decisionPrompt.value.length;
  els.charCounter.textContent = `${len} / 1800`;
}

function showFormError(message) {
  if (!message) {
    els.formError.hidden = true;
    els.formError.textContent = "";
    return;
  }
  els.formError.textContent = message;
  els.formError.hidden = false;
}

function renderTemplates() {
  els.templateGrid.innerHTML = state.templates
    .map((tpl) => {
      const active = tpl.id === state.activeTemplateId;
      return `
        <button
          type="button"
          class="template-card ${active ? "is-active" : ""}"
          data-template-id="${escapeHtml(tpl.id)}"
          role="radio"
          aria-checked="${active ? "true" : "false"}"
        >
          <span class="template-code">${escapeHtml(tpl.code)}</span>
          <span class="template-name">${escapeHtml(tpl.shortLabel)}</span>
        </button>
      `;
    })
    .join("");
}

function selectTemplate(templateId) {
  const tpl = state.templates.find((t) => t.id === templateId) || state.templates[0];
  state.activeTemplateId = tpl.id;
  els.decisionTitle.value = tpl.defaultTitle;
  els.decisionPrompt.value = tpl.defaultPrompt;
  updateCharCounter();
  showFormError("");
  renderTemplates();
}

function setPosture(posture) {
  state.posture = posture;
  document.querySelectorAll(".posture-btn").forEach((btn) => {
    const active = btn.dataset.posture === posture;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-pressed", active ? "true" : "false");
  });
}

function renderGatewayStatus() {
  const gw = state.gatewayStatus;
  if (!gw) return;

  const isLive = Boolean(gw.liveReady);
  els.gatewayStatusBadge.classList.remove("is-loading", "is-live", "is-local");
  els.gatewayStatusBadge.classList.add(isLive ? "is-live" : "is-local");
  els.gatewayStatusText.textContent = isLive
    ? "NETLIFY AI GATEWAY · LIVE 3-MODEL CONSENSUS"
    : "LOCAL PREVIEW · OFFLINE REPLAY";

  els.providerCountPill.textContent = `${gw.activeProviderCount}/${gw.totalProviders}`;
  els.modeFootNote.textContent = isLive
    ? `Live zero-key Netlify AI Gateway detected (${gw.activeProviderCount}/3 frontier providers). Cap: ${gw.creditGuard.maxOutputTokensPerModel} tokens/model · ${gw.creditGuard.rateLimitMax} runs/10m per IP.`
    : `Local Preview / Offline Replay active (no Gateway env vars locally). Deploy to Netlify to unlock live zero-key OpenAI + Gemini + Anthropic routing.`;

  renderTelemetryDrawer();
}

function renderTelemetryDrawer() {
  const gw = state.gatewayStatus;
  if (!gw) {
    els.telemetryDrawerBody.innerHTML = `<p class="mono-meta">Loading live gateway telemetry...</p>`;
    return;
  }

  const isLive = Boolean(gw.liveReady);
  const lastProviders = gw.telemetry?.lastProviders || {};

  const providerCards = gw.providers
    .map((p) => {
      const last = lastProviders[p.providerId];
      const statusBadge = p.configured
        ? `<span class="verdict-badge verdict-APPROVE">DETECTED</span>`
        : `<span class="verdict-badge verdict-CAUTION">OFFLINE LOCALLY</span>`;
      const endpointText = p.endpointPreview
        ? `<span class="code-inline">${escapeHtml(p.endpointPreview)}</span>`
        : `<span class="mono-meta">Auto-injected after first netlify deploy --prod</span>`;
      const lastRunLine = last
        ? `Last call: <strong>${escapeHtml(last.status.toUpperCase())}</strong> · ${last.latencyMs}ms${last.httpStatus ? ` (HTTP ${last.httpStatus})` : ""}`
        : `No council run recorded in this worker instance yet.`;

      return `
        <div class="telemetry-provider-card" style="--provider-accent: ${escapeHtml(p.accent)}">
          <div class="telemetry-provider-top">
            <div>
              <strong>${escapeHtml(p.providerName)}</strong>
              <span class="code-inline">${escapeHtml(p.model)}</span>
            </div>
            ${statusBadge}
          </div>
          <div class="mono-meta">Env Pair: <span class="code-inline">${escapeHtml(p.envUrlVar)}</span> + <span class="code-inline">${escapeHtml(p.envKeyVar)}</span></div>
          <div class="mono-meta">Endpoint: ${endpointText}</div>
          <div class="mono-meta">${lastRunLine}</div>
        </div>
      `;
    })
    .join("");

  els.telemetryDrawerBody.innerHTML = `
    <div class="telemetry-banner ${isLive ? "is-live" : "is-local"}">
      <div class="telemetry-banner-title">${escapeHtml(gw.modeLabel)}</div>
      <p class="telemetry-banner-copy">
        ${
          isLive
            ? "Netlify AI Gateway is actively injecting zero-key credentials at runtime. One parallel POST /api/council call fans out to OpenAI, Google Gemini, and Anthropic simultaneously."
            : "Running in transparent Local Preview / Offline Replay mode because Netlify AI Gateway runtime env vars are absent locally. Zero user API keys are hardcoded or required."
        }
      </p>
    </div>

    <div>
      <p class="telemetry-section-title">01 // MULTI-PROVIDER GATEWAY ENDPOINTS</p>
      <div class="telemetry-provider-list">${providerCards}</div>
    </div>

    <div>
      <p class="telemetry-section-title">02 // EXPLICIT GATEWAY &amp; CREDIT-GUARD CONTROLS</p>
      <div class="telemetry-kv-grid">
        <div class="telemetry-kv">
          <span class="telemetry-kv-label">USER API KEYS REQUIRED</span>
          <span class="telemetry-kv-val">0 (ZERO-KEY)</span>
        </div>
        <div class="telemetry-kv">
          <span class="telemetry-kv-label">EXPLICIT GATEWAY VARS</span>
          <span class="telemetry-kv-val">${gw.explicitGateway?.detected ? "DETECTED" : "STANDBY"}</span>
        </div>
        <div class="telemetry-kv">
          <span class="telemetry-kv-label">OUTPUT TOKEN CAP</span>
          <span class="telemetry-kv-val">${gw.creditGuard.maxOutputTokensPerModel} / model</span>
        </div>
        <div class="telemetry-kv">
          <span class="telemetry-kv-label">PER-IP RATE GUARD</span>
          <span class="telemetry-kv-val">${gw.creditGuard.rateLimitMax} req / ${Math.round(gw.creditGuard.rateLimitWindowSec / 60)}m</span>
        </div>
        <div class="telemetry-kv">
          <span class="telemetry-kv-label">COUNCIL RUNS (WORKER)</span>
          <span class="telemetry-kv-val">${gw.telemetry?.totalRuns ?? 0} total (${gw.telemetry?.liveRuns ?? 0} live)</span>
        </div>
        <div class="telemetry-kv">
          <span class="telemetry-kv-label">RUNTIME CONTEXT</span>
          <span class="telemetry-kv-val">${escapeHtml((gw.netlifyRuntime?.context || "local").toUpperCase())}</span>
        </div>
      </div>
    </div>
  `;
}

function renderLoadingModels() {
  const providers = [
    { name: "OpenAI", model: "gpt-5.4-nano", accent: "#2563EB" },
    { name: "Google Gemini", model: "gemini-3.5-flash-lite", accent: "#059669" },
    { name: "Anthropic", model: "claude-haiku-5-5", accent: "#D97706" },
  ];

  els.modelsGrid.innerHTML = providers
    .map(
      (p) => `
      <article class="model-card is-loading" style="--provider-accent: ${p.accent}">
        <div class="model-card-head">
          <div class="provider-identity">
            <div class="provider-row">
              <span class="provider-dot"></span>
              <span class="provider-name">${p.name}</span>
            </div>
            <span class="model-id">${p.model}</span>
          </div>
          <span class="latency-pill">QUERYING...</span>
        </div>
        <div class="loading-pulse" style="width: 56%"></div>
        <div class="loading-pulse" style="width: 92%"></div>
        <div class="loading-pulse" style="width: 84%"></div>
        <div class="loading-pulse" style="width: 78%"></div>
        <div class="loading-pulse" style="width: 66%"></div>
      </article>
    `
    )
    .join("");
}

function renderDecision(decision) {
  state.currentDecision = decision;
  const c = decision.consensus;
  const dissenterIds = new Set((c.dissenters || []).map((d) => d.providerId));

  // Header state chip
  els.runStateBadge.classList.remove("is-live", "is-replay");
  if (decision.isSamplePreview) {
    els.runStateBadge.textContent = "SAMPLE BRIEFING · CLICK RUN";
  } else if (decision.mode === "live-gateway") {
    els.runStateBadge.textContent = "LIVE · NETLIFY AI GATEWAY";
    els.runStateBadge.classList.add("is-live");
  } else {
    els.runStateBadge.textContent = "OFFLINE REPLAY · LOCAL PREVIEW";
    els.runStateBadge.classList.add("is-replay");
  }

  // Consensus verdict stamp
  const statusClass =
    c.status === "UNANIMOUS"
      ? "is-unanimous"
      : c.status === "CONTESTED"
      ? "is-contested"
      : "is-split";
  els.consensusVerdictChip.className = `verdict-stamp ${statusClass}`;
  els.consensusVerdictChip.textContent = c.label;

  els.activeDecisionTitle.textContent = decision.input.title;

  // Metrics strip
  els.consensusScoreValue.textContent = `${c.consensusScore}%`;
  els.consensusMeterBar.setAttribute("aria-valuenow", String(c.consensusScore));
  els.consensusMeterFill.style.width = `${c.consensusScore}%`;
  els.consensusMeterFill.className = `meter-fill ${statusClass}`;

  els.quorumValue.textContent = `${c.quorum.active} / ${c.quorum.total}`;
  els.soleCatchValue.textContent = String(c.soleCatchCount ?? 0);
  els.latencyValue.textContent = `${decision.wallClockMs} ms`;
  els.routeValue.textContent = decision.isSamplePreview
    ? "SAMPLE"
    : decision.mode === "live-gateway"
    ? "AI GATEWAY"
    : "LOCAL REPLAY";
  els.recommendedActionText.textContent = c.recommendedAction;

  // 3 Frontier Model Cards
  els.modelsGrid.innerHTML = decision.models
    .map((m) => {
      const isDissenter = dissenterIds.has(m.providerId) && c.status !== "UNANIMOUS";
      if (m.status !== "ok" || !m.analysis) {
        return `
          <article class="model-card" style="--provider-accent: ${escapeHtml(m.accent)}">
            <div class="model-card-head">
              <div class="provider-identity">
                <div class="provider-row">
                  <span class="provider-dot"></span>
                  <span class="provider-name">${escapeHtml(m.providerName)}</span>
                </div>
                <span class="model-id">${escapeHtml(m.model)}</span>
              </div>
              <span class="latency-pill">${m.latencyMs} ms</span>
            </div>
            <div class="verdict-row">
              <span class="verdict-badge verdict-ERROR">DEGRADED / SKIPPED</span>
            </div>
            <p class="model-headline">${escapeHtml(m.error || "Provider did not respond within timeout budget.")}</p>
            <p class="mono-meta">Graceful quorum fallback active: consensus computed across remaining live models.</p>
          </article>
        `;
      }

      const a = m.analysis;
      const argsHtml = a.arguments
        .map(
          (arg, i) => `
            <li class="arg-item">
              <span class="arg-index">0${i + 1}</span>
              <span>${escapeHtml(arg)}</span>
            </li>
          `
        )
        .join("");

      return `
        <article class="model-card ${isDissenter ? "is-dissenter" : ""}" style="--provider-accent: ${escapeHtml(m.accent)}">
          <div class="model-card-head">
            <div class="provider-identity">
              <div class="provider-row">
                <span class="provider-dot"></span>
                <span class="provider-name">${escapeHtml(m.providerName)}</span>
              </div>
              <span class="model-id">${escapeHtml(m.model)}</span>
            </div>
            <div class="model-meta-right">
              <span class="latency-pill">${m.latencyMs} ms</span>
              ${isDissenter ? `<span class="dissent-flag">DISSENT</span>` : ""}
            </div>
          </div>

          <div class="verdict-row">
            <span class="verdict-badge verdict-${escapeHtml(a.verdict)}">${escapeHtml(a.verdict === a.actionLabel ? a.verdict : `${a.verdict} · ${a.actionLabel}`)}</span>
            <div class="confidence-box" title="Model confidence">
              <div class="conf-bar" aria-hidden="true">
                <div class="conf-bar-fill" style="width: ${a.confidence}%"></div>
              </div>
              <span>${a.confidence}%</span>
            </div>
          </div>

          <p class="model-headline">${escapeHtml(a.headline)}</p>

          <ol class="arg-list">${argsHtml}</ol>

          <div class="unique-risk-box">
            <div class="unique-risk-head">
              <span>RISK · ${escapeHtml(a.uniqueRisk.category)}</span>
              <span class="severity-tag severity-${escapeHtml(a.uniqueRisk.severity)}">${escapeHtml(a.uniqueRisk.severity)}</span>
            </div>
            <p class="unique-risk-title">${escapeHtml(a.uniqueRisk.title)}</p>
          </div>

          <div class="next-step-footer">
            <strong>NEXT:</strong> ${escapeHtml(a.nextStep)}
          </div>
        </article>
      `;
    })
    .join("");

  // Blind-Spot & Dissent Radar
  els.blindSpotSummaryTag.textContent = `${c.soleCatchCount} SOLE CATCH${c.soleCatchCount === 1 ? "" : "ES"}`;
  els.blindSpotList.innerHTML = (c.blindSpots || []).length
    ? c.blindSpots
        .map((bs) => {
          const isSole = bs.signalType === "SOLE_CATCH";
          const caughtNames = bs.caughtBy.map((x) => x.providerName).join(", ");
          const missedLine =
            bs.missedBy && bs.missedBy.length
              ? `<div class="blindspot-missed">Missed by: ${escapeHtml(bs.missedBy.join(" & "))}</div>`
              : "";
          return `
            <article class="blindspot-card ${isSole ? "is-sole" : ""}">
              <div class="blindspot-top">
                <span class="signal-pill">${escapeHtml(bs.signalLabel)} · ${escapeHtml(bs.severity)}</span>
                <span class="blindspot-catchers">${escapeHtml(caughtNames)} · ${escapeHtml(bs.category)}</span>
              </div>
              <h4 class="blindspot-title">${escapeHtml(bs.title)}</h4>
              <p class="blindspot-mitigation"><strong>Mitigation:</strong> ${escapeHtml(bs.mitigation)}</p>
              ${missedLine}
            </article>
          `;
        })
        .join("")
    : `<p class="mono-meta">No unique blind spots surfaced for this decision.</p>`;

  renderExportTab();
}

function renderExportTab() {
  const tab = state.activeExportTab;
  const exportsObj = state.currentDecision?.exports || {};
  els.exportPreview.textContent = exportsObj[tab] || "";

  const hints = {
    adrMarkdown: {
      hint: "Markdown ADR · GitHub / Notion",
      btn: "Copy ADR Markdown",
    },
    slackSummary: {
      hint: "Slack Block · #incidents / #releases",
      btn: "Copy Slack Summary",
    },
    jiraMarkdown: {
      hint: "Jira / Linear · Risk Checklist",
      btn: "Copy Jira Ticket",
    },
  };

  const meta = hints[tab] || hints.adrMarkdown;
  els.exportFormatHint.textContent = meta.hint;
  els.copyRecordBtn.textContent = meta.btn;

  document.querySelectorAll(".tab-btn").forEach((btn) => {
    const active = btn.dataset.exportTab === tab;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-selected", active ? "true" : "false");
  });
}

function renderHistory() {
  els.historyCount.textContent = String(state.history.length);
  if (!state.history.length) {
    els.historyList.innerHTML = `<li class="history-empty">Run a council to log decisions locally.</li>`;
    return;
  }
  els.historyList.innerHTML = state.history
    .map(
      (item, index) => `
      <li>
        <button type="button" class="history-item-btn" data-history-index="${index}">
          <div class="history-item-top">
            <span class="history-item-title">${escapeHtml(item.input.title)}</span>
            <span class="mono-chip">${escapeHtml(item.consensus.code)}</span>
          </div>
          <span class="history-item-meta">${escapeHtml(item.input.templateCode)} · ${escapeHtml(item.consensus.majorityVerdict)} · ${item.wallClockMs}ms</span>
        </button>
      </li>
    `
    )
    .join("");
}

async function fetchGatewayStatus() {
  try {
    const res = await fetch("/api/gateway-status", { headers: { Accept: "application/json" } });
    if (!res.ok) throw new Error(`Status HTTP ${res.status}`);
    const data = await res.json();
    state.gatewayStatus = data;
    if (Array.isArray(data.templates) && data.templates.length) {
      state.templates = data.templates;
      renderTemplates();
    }
    renderGatewayStatus();
  } catch {
    els.gatewayStatusBadge.classList.remove("is-loading");
    els.gatewayStatusBadge.classList.add("is-local");
    els.gatewayStatusText.textContent = "LOCAL PREVIEW · GATEWAY STANDBY";
  }
}

async function runCouncil(event) {
  if (event) event.preventDefault();
  if (state.isRunning) return;

  const title = els.decisionTitle.value.trim();
  const prompt = els.decisionPrompt.value.trim();

  if (prompt.length < 24) {
    showFormError("Provide at least 24 characters of technical context before convening the 3-model council.");
    els.decisionPrompt.focus();
    return;
  }

  showFormError("");
  state.isRunning = true;
  els.runCouncilBtn.disabled = true;
  els.runCouncilLabel.textContent = "Convening 3 Models...";
  renderLoadingModels();

  try {
    const res = await fetch("/api/council", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        templateId: state.activeTemplateId,
        posture: state.posture,
        title,
        prompt,
      }),
    });

    const data = await res.json();
    if (!res.ok) {
      throw new Error(data?.error || `Council API returned HTTP ${res.status}`);
    }

    renderDecision(data);
    saveHistory(data);
    // Refresh live worker telemetry silently
    fetchGatewayStatus();
  } catch (err) {
    showFormError(err?.message || "Failed to execute council request.");
    renderDecision(state.currentDecision);
  } finally {
    state.isRunning = false;
    els.runCouncilBtn.disabled = false;
    els.runCouncilLabel.textContent = "Run 3-Model Council";
  }
}

async function copyTextWithFeedback(text, buttonEl, defaultLabel) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    buttonEl.textContent = "Copied ✓";
    setTimeout(() => {
      buttonEl.textContent = defaultLabel;
    }, 1600);
  } catch {
    buttonEl.textContent = "Copy failed";
    setTimeout(() => {
      buttonEl.textContent = defaultLabel;
    }, 1600);
  }
}

function openTelemetryDrawer() {
  els.telemetryBackdrop.hidden = false;
  els.telemetryDrawer.hidden = false;
  fetchGatewayStatus();
  els.closeTelemetryBtn.focus();
}

function closeTelemetryDrawer() {
  els.telemetryBackdrop.hidden = true;
  els.telemetryDrawer.hidden = true;
}

function openCardModal() {
  renderExecutiveCardCanvas(els.decisionCardCanvas, state.currentDecision);
  els.cardModalBackdrop.hidden = false;
  els.downloadCardPngBtn.focus();
}

function closeCardModal() {
  els.cardModalBackdrop.hidden = true;
}

function downloadCardPng() {
  renderExecutiveCardCanvas(els.decisionCardCanvas, state.currentDecision);
  const slug = (state.currentDecision?.input?.title || "decision")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 42);
  const link = document.createElement("a");
  link.download = `councilgrid-${slug || "decision"}-1200x630.png`;
  link.href = els.decisionCardCanvas.toDataURL("image/png");
  link.click();
}

function bindEvents() {
  els.templateGrid.addEventListener("click", (e) => {
    const card = e.target.closest("[data-template-id]");
    if (card) selectTemplate(card.dataset.templateId);
  });

  document.querySelectorAll(".posture-btn").forEach((btn) => {
    btn.addEventListener("click", () => setPosture(btn.dataset.posture));
  });

  els.decisionPrompt.addEventListener("input", updateCharCounter);

  els.decisionPrompt.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      runCouncil();
    }
  });

  els.councilForm.addEventListener("submit", runCouncil);

  els.resetSampleBtn.addEventListener("click", () => selectTemplate(state.activeTemplateId));

  els.historyList.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-history-index]");
    if (!btn) return;
    const item = state.history[Number(btn.dataset.historyIndex)];
    if (!item) return;
    state.activeTemplateId = item.input.templateId;
    els.decisionTitle.value = item.input.title;
    els.decisionPrompt.value = item.input.prompt;
    setPosture(item.input.posture || "balanced");
    updateCharCounter();
    renderTemplates();
    renderDecision(item);
  });

  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.activeExportTab = btn.dataset.exportTab;
      renderExportTab();
    });
  });

  els.copyRecordBtn.addEventListener("click", () => {
    const label = els.copyRecordBtn.textContent;
    const text = state.currentDecision?.exports?.[state.activeExportTab] || "";
    copyTextWithFeedback(text, els.copyRecordBtn, label);
  });

  els.quickCopyAdrBtn.addEventListener("click", () => {
    const text = state.currentDecision?.exports?.adrMarkdown || "";
    copyTextWithFeedback(text, els.quickCopyAdrBtn, "Copy ADR");
  });

  els.gatewayStatusBadge.addEventListener("click", openTelemetryDrawer);
  els.openTelemetryBtn.addEventListener("click", openTelemetryDrawer);
  els.closeTelemetryBtn.addEventListener("click", closeTelemetryDrawer);
  els.telemetryBackdrop.addEventListener("click", closeTelemetryDrawer);

  els.exportCardBtn.addEventListener("click", openCardModal);
  els.closeCardModalBtn.addEventListener("click", closeCardModal);
  els.closeCardModalBtn2.addEventListener("click", closeCardModal);
  els.cardModalBackdrop.addEventListener("click", (e) => {
    if (e.target === els.cardModalBackdrop) closeCardModal();
  });
  els.downloadCardPngBtn.addEventListener("click", downloadCardPng);

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closeTelemetryDrawer();
      closeCardModal();
    }
  });
}

function init() {
  loadHistory();
  renderTemplates();
  selectTemplate("incident");
  renderHistory();
  renderDecision(INITIAL_SAMPLE_DECISION);
  bindEvents();
  fetchGatewayStatus();
}

init();
