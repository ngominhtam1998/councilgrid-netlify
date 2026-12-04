export const WORK_TEMPLATES = Object.freeze([
  {
    id: "incident",
    code: "01",
    shortLabel: "Incident Triage",
    label: "Production Incident Triage",
    description: "Assess root cause, blast radius, and rollback vs. hotfix under active latency or error spikes.",
    actionChoices: ["ROLLBACK", "HOTFIX", "MITIGATE"],
    defaultTitle: "Checkout p99 Latency Spike Post-v2.48.3",
    defaultPrompt:
      "Alert Sev-2: Checkout p99 latency jumped from 140ms to 4,820ms 14 minutes after deploying v2.48.3 (Redis read-replica failover + Stripe webhook retry concurrency increased from 8 to 32). Error rate 3.4% on POST /api/orders/confirm. Postgres primary CPU at 91%, PgBouncer queue depth 180/200. About 1,400 orders/min in flight; Stripe webhook queue has 6,200 pending retries.",
    systemLens:
      "Evaluate as a Staff SRE / Incident Commander deciding between immediate rollback, targeted hotfix, or traffic/concurrency mitigation. Prioritize customer blast radius, stateful side-effects, and safe recovery order.",
  },
  {
    id: "rfc",
    code: "02",
    shortLabel: "RFC / Architecture",
    label: "Architecture / RFC Trade-off Review",
    description: "Stress-test latency, operational cost, failure modes, and hidden migration blind spots.",
    actionChoices: ["PROCEED", "REVISE", "HOLD"],
    defaultTitle: "RFC-042: Real-Time ClickHouse Billing Pipeline",
    defaultPrompt:
      "RFC-042 proposes replacing our nightly Snowflake billing rollup with Kafka -> ClickHouse materialized views + Edge API cache serving 18,000 B2B seats. Expected query p95 drops from 3.2s to 85ms. Team has 3 backend engineers (zero production ClickHouse ops experience), 6-week deadline before Q1 SOC2 enterprise audit, and 14-month backfill requirement with strict idempotent invoice totals.",
    systemLens:
      "Evaluate as a Principal Systems Architect auditing operational complexity, data consistency, team bandwidth, audit/compliance constraints, and reversible staging strategies.",
  },
  {
    id: "release",
    code: "03",
    shortLabel: "Release Gate",
    label: "PR / Release Go-No-Go Gate",
    description: "Independent SHIP / HOLD / BLOCK release readiness vote with concrete blockers and canary guardrails.",
    actionChoices: ["SHIP", "HOLD", "BLOCK"],
    defaultTitle: "Release v4.12.0: Stateless Ed25519 OAuth JWTs",
    defaultPrompt:
      "PR #1894 (Release v4.12.0) migrates OAuth session tokens from opaque Postgres lookup to stateless Ed25519 JWTs (15m TTL, JWKS rotation endpoint) and adds nullable tenant_region column with online backfill. Unit + integration tests 412/412 green. Staging soak ran 45 minutes at 5% prod replay traffic. Database rollback migration has not yet been tested against read-replicas; emergency token revocation currently relies on waiting for 15m TTL expiry.",
    systemLens:
      "Evaluate as a Release Engineering & AppSec reviewer voting SHIP (APPROVE), HOLD (CAUTION), or BLOCK (BLOCK). Scrutinize rollback safety, auth/security invariants, migration lock risk, and canary blast radius.",
  },
  {
    id: "escalation",
    code: "04",
    shortLabel: "Customer Escalation",
    label: "Customer Escalation & Spec Clarity",
    description: "Unpack ambiguous enterprise tickets into missing specs, SLA impossibilities, and negotiation actions.",
    actionChoices: ["PROCEED", "CLARIFY", "ESCALATE"],
    defaultTitle: "Acme Logistics ($180k ARR) Friday Export Blocker",
    defaultPrompt:
      "Enterprise renewal escalation (Acme Logistics, $180k ARR, renewing in 9 days): Customer VP writes 'Export API must guarantee sub-second CSV downloads for 2M-row warehouse ledgers with custom ERP column mapping, HIPAA-grade immutable audit logs, and zero-downtime cutover by Friday 5pm.' No sample ERP schema, no concurrency ceiling, and no signed BAA exists on current contract tier.",
    systemLens:
      "Evaluate as a Staff Solutions Architect & Product Lead dissecting physical/technical impossibilities, missing specification contracts, legal/SLA exposure, and phased delivery options.",
  },
]);

export function getTemplateById(id) {
  return WORK_TEMPLATES.find((t) => t.id === id) || WORK_TEMPLATES[0];
}

const DEFAULT_REPLAY_LIBRARY = Object.freeze({
  incident: {
    openai: {
      verdict: "BLOCK",
      actionLabel: "ROLLBACK",
      confidence: 89,
      headline: "Clamp webhook concurrency immediately and roll back v2.48.3 to clear PgBouncer starvation.",
      arguments: [
        "Raising Stripe webhook concurrency 4x (8 -> 32) directly correlates with PgBouncer queue saturation (180/200) and 91% Postgres primary CPU.",
        "Checkout p99 at 4,820ms threatens 1,400 orders/min; isolating background webhook workers restores synchronous checkout headroom fastest.",
        "Redis read-replica failover adds cache miss amplification onto Postgres primary right as retry storms peak.",
      ],
      uniqueRisk: {
        title: "PgBouncer saturation cascades into checkout payment timeouts",
        severity: "HIGH",
        category: "LATENCY",
        mitigation: "Throttle webhook consumer concurrency back to 4–8 before restarting checkout pods.",
      },
      nextStep: "Scale Stripe webhook workers down to concurrency=4 and initiate v2.48.3 rollback.",
      latencyMs: 642,
    },
    gemini: {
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
      latencyMs: 498,
    },
    anthropic: {
      verdict: "BLOCK",
      actionLabel: "ROLLBACK",
      confidence: 91,
      headline: "Halt v2.48.3 immediately; combined Redis failover plus 4x webhook fan-in creates a retry feedback loop.",
      arguments: [
        "91% primary CPU plus 180/200 pool queue means any slow query now triggers checkout timeouts, generating even more client retries.",
        "Two coupled changes shipped in one release (Redis failover + webhook concurrency) prevent safe live hotfix diagnosis.",
        "Protecting revenue path (/api/orders/confirm) takes absolute precedence over clearing the async webhook backlog.",
      ],
      uniqueRisk: {
        title: "Client checkout retries amplify load into a non-recoverable thundering herd",
        severity: "HIGH",
        category: "RELIABILITY",
        mitigation: "Enable shed-load circuit breaker on webhook consumers and restore v2.48.2 baseline.",
      },
      nextStep: "Declare Sev-2 mitigation: isolate webhook queue, rollback v2.48.3, verify p99 < 300ms.",
      latencyMs: 785,
    },
  },
  rfc: {
    openai: {
      verdict: "CAUTION",
      actionLabel: "REVISE",
      confidence: 86,
      headline: "De-scope to read-cache + incremental Snowflake views first; full ClickHouse swap exceeds 6-week runway.",
      arguments: [
        "Zero team experience operating ClickHouse clusters makes a 6-week production migration with 14-month backfill high risk.",
        "Serving 18,000 B2B seats at <150ms p95 is achievable via pre-materialized Postgres/Edge summaries without new infra.",
        "Keeping Snowflake as billing ledger of record protects invoice parity while validating streaming ingestion in shadow mode.",
      ],
      uniqueRisk: {
        title: "ClickHouse ReplacingMergeTree eventual deduplication can drift invoice totals during backfill",
        severity: "HIGH",
        category: "DATA_INTEGRITY",
        mitigation: "Require deterministic reconciliation diff checks against Snowflake before serving customer invoices.",
      },
      nextStep: "Split RFC-042 into Phase 1 Edge read-cache (2 wks) and Phase 2 shadow ClickHouse validation.",
      latencyMs: 688,
    },
    gemini: {
      verdict: "APPROVE",
      actionLabel: "PROCEED",
      confidence: 77,
      headline: "Proceed via managed ClickHouse Cloud with shadow-read parity to unlock 85ms p95 latency.",
      arguments: [
        "Managed ClickHouse Cloud removes 80% of cluster ops burden for a 3-engineer team compared to self-hosting.",
        "Kafka topic compaction paired with deterministic billing event keys keeps materialized view rollups fast and scalable.",
        "Edge API cache absorbs burst dashboard reads cleanly while keeping warehouse compute predictable.",
      ],
      uniqueRisk: {
        title: "Unbounded Kafka consumer lag during 14-month historical backfill spikes cloud egress cost",
        severity: "MEDIUM",
        category: "COST",
        mitigation: "Bulk-load historical parquet directly from object storage instead of replaying 14 months through Kafka.",
      },
      nextStep: "Approve RFC with managed ClickHouse Cloud + direct S3 parquet backfill constraint.",
      latencyMs: 521,
    },
    anthropic: {
      verdict: "BLOCK",
      actionLabel: "HOLD",
      confidence: 90,
      headline: "Hold architecture cutover until post-Q1 SOC2 audit; introducing two new data stores breaks change-control scope.",
      arguments: [
        "Adding Kafka and ClickHouse inside the billing boundary 6 weeks before SOC2 forces fresh access, backup, and DR evidence.",
        "Three engineers cannot simultaneously deliver backfill reconciliation, on-call runbooks, and audit artifacts cleanly.",
        "Edge caching over existing nightly rollups captures immediate UX win without touching financial system-of-record controls.",
      ],
      uniqueRisk: {
        title: "Introducing new production billing datastores inside the Q1 SOC2 window jeopardizes audit sign-off",
        severity: "HIGH",
        category: "SLA_SCOPE",
        mitigation: "Freeze billing system-of-record architecture until SOC2 sign-off; ship read-only Edge cache now.",
      },
      nextStep: "Confirm SOC2 auditor scope impact before provisioning Kafka or ClickHouse in production.",
      latencyMs: 814,
    },
  },
  release: {
    openai: {
      verdict: "CAUTION",
      actionLabel: "HOLD",
      confidence: 88,
      headline: "Hold v4.12.0 until replica rollback migration is verified under load and dual-token fallback is enabled.",
      arguments: [
        "An untested rollback script on read-replicas can trigger replication lag or schema mismatch during an emergency revert.",
        "45 minutes of 5% replay soak does not exercise JWKS key rotation boundaries or clock-skew edge cases across regions.",
        "Adding nullable tenant_region is safe forward-only if deployed as a decoupled expand-phase migration.",
      ],
      uniqueRisk: {
        title: "Untested read-replica rollback script risks replication stall during emergency revert",
        severity: "HIGH",
        category: "ROLLBACK",
        mitigation: "Run dry-run rollback rehearsal on a prod-sized staging replica snapshot before tagging release.",
      },
      nextStep: "Decouple schema migration PR, test replica rollback on snapshot, then canary JWTs at 1%.",
      latencyMs: 615,
    },
    gemini: {
      verdict: "APPROVE",
      actionLabel: "SHIP",
      confidence: 79,
      headline: "Ship behind a 5% canary flag; 412/412 green tests and nullable column keep forward blast radius low.",
      arguments: [
        "Nullable tenant_region avoids full-table exclusive lock in modern Postgres and allows zero-downtime progressive backfill.",
        "Ed25519 JWT validation eliminates synchronous Postgres session reads on every API call, reducing auth latency.",
        "A 15-minute TTL limits exposure window for routine sessions when paired with refresh-token revocation.",
      ],
      uniqueRisk: {
        title: "JWKS cache stale window across edge PoPs can briefly reject newly rotated Ed25519 keys",
        severity: "MEDIUM",
        category: "LATENCY",
        mitigation: "Pre-publish next public key in JWKS 30 minutes before activating signing rotation.",
      },
      nextStep: "Enable dual-verify middleware and roll out JWT issuance to 5% internal tenants first.",
      latencyMs: 472,
    },
    anthropic: {
      verdict: "BLOCK",
      actionLabel: "BLOCK",
      confidence: 92,
      headline: "Block release: lack of immediate revocation for compromised OAuth sessions breaks incident containment.",
      arguments: [
        "Waiting 15 minutes for TTL expiry after an account takeover or employee offboarding leaves active tokens exploitable.",
        "Stateless JWTs without a compact denylist or session-version check regress security posture vs. current opaque tokens.",
        "Combining auth architecture replacement with a tenant_region schema backfill unnecessarily couples two critical paths.",
      ],
      uniqueRisk: {
        title: "Zero instant token-revocation kill switch leaves compromised OAuth sessions live for up to 15 minutes",
        severity: "HIGH",
        category: "SECURITY",
        mitigation: "Add Redis/Edge short-TTL jti denylist or epoch check before replacing opaque DB sessions.",
      },
      nextStep: "Implement emergency jti revocation check and split tenant_region migration into separate PR.",
      latencyMs: 764,
    },
  },
  escalation: {
    openai: {
      verdict: "CAUTION",
      actionLabel: "CLARIFY",
      confidence: 87,
      headline: "Clarify sync vs. async contract immediately: sub-second full download of 2M CSV rows is physically impossible.",
      arguments: [
        "A 2M-row ledger CSV is ~250–600MB uncompressed; sub-second HTTP response can only return a job handle or first stream chunk.",
        "Without Acme's ERP column mapping schema and peak concurrency count, Friday cutover guarantees silent export breakage.",
        "Propose sub-second job initiation + streaming pre-signed object download as the concrete SLA definition.",
      ],
      uniqueRisk: {
        title: "Sub-second SLA on 2M-row CSV violates network bandwidth physics unless redefined as async stream start",
        severity: "HIGH",
        category: "LATENCY",
        mitigation: "Align in writing on <500ms export-job start + streamed gzip CSV download via signed URL.",
      },
      nextStep: "Send written SLA clarification + request ERP mapping JSON by tomorrow 10am.",
      latencyMs: 590,
    },
    gemini: {
      verdict: "CAUTION",
      actionLabel: "CLARIFY",
      confidence: 83,
      headline: "Offer phased Friday milestone: async chunked export API now, custom ERP mapper once schema is signed off.",
      arguments: [
        "Protecting the $180k ARR renewal requires giving Acme a credible Friday deliverable without over-promising unverified code.",
        "Zero-downtime cutover is straightforward via versioned /v2/exports endpoint running parallel to legacy export.",
        "Clarifying row-level filtering and concurrency ceiling prevents surprise warehouse read spikes.",
      ],
      uniqueRisk: {
        title: "Unbounded concurrent 2M-row export queries can starve shared multi-tenant reporting replicas",
        severity: "MEDIUM",
        category: "RELIABILITY",
        mitigation: "Isolate bulk CSV worker pool with per-tenant concurrency cap and read-replica routing.",
      },
      nextStep: "Propose two-phase renewal addendum: v2 async export Friday, custom mapper + load sign-off next week.",
      latencyMs: 486,
    },
    anthropic: {
      verdict: "BLOCK",
      actionLabel: "ESCALATE",
      confidence: 93,
      headline: "Escalate to Legal & VP Sales: committing to HIPAA-grade controls without an executed BAA creates compliance liability.",
      arguments: [
        "Delivering 'HIPAA-grade immutable audit logs' on a non-BAA contract tier creates unpriced regulatory exposure.",
        "Immutable WORM audit retention, PHI scoping, and encryption key policies cannot be safely bolted on in 4 days.",
        "Customer escalation combines technical ambiguity with contractual scope expansion that engineering alone cannot waive.",
      ],
      uniqueRisk: {
        title: "Committing to HIPAA audit guarantees without an executed BAA exposes company to regulatory breach",
        severity: "HIGH",
        category: "SECURITY",
        mitigation: "Require Legal/Security sign-off and separate BAA enterprise tier before handling regulated ledger fields.",
      },
      nextStep: "Loop Legal + Account Executive immediately to decouple HIPAA BAA from Friday's export API cutover.",
      latencyMs: 749,
    },
  },
});

function adjustForPosture(baseAnalysis, posture) {
  const clone = structuredClone(baseAnalysis);
  if (posture === "strict" && clone.verdict === "APPROVE") {
    clone.verdict = "CAUTION";
    clone.actionLabel = "HOLD";
    clone.confidence = Math.min(95, clone.confidence + 4);
    clone.headline = `[Strict Posture] ${clone.headline}`;
  } else if (posture === "velocity" && clone.verdict === "BLOCK" && clone.confidence < 90) {
    clone.verdict = "CAUTION";
    clone.actionLabel = "MITIGATE";
  }
  return clone;
}

/**
 * Deterministic Local Preview / Offline Replay generator.
 * Used ONLY when Netlify AI Gateway env vars are absent locally.
 * Handles both the 4 flagship templates and arbitrary custom engineering prompts.
 */
export function buildOfflineReplay({ templateId, title, prompt, posture, modelsConfig }) {
  const template = getTemplateById(templateId);
  const normalizedDefault = template.defaultPrompt.slice(0, 60).toLowerCase();
  const isDefaultScenario = prompt.toLowerCase().includes(normalizedDefault);

  if (isDefaultScenario && DEFAULT_REPLAY_LIBRARY[template.id]) {
    const preset = DEFAULT_REPLAY_LIBRARY[template.id];
    return modelsConfig.map((cfg) => {
      const sample = preset[cfg.providerId];
      const analysis = adjustForPosture(sample, posture);
      return {
        providerId: cfg.providerId,
        providerName: cfg.providerName,
        accent: cfg.accent,
        model: cfg.model,
        status: "ok",
        mode: "local-preview",
        latencyMs: sample.latencyMs,
        usage: { inputTokens: 218, outputTokens: 284 },
        analysis,
      };
    });
  }

  // Intelligent deterministic analysis for custom prompts in local preview mode
  const lower = `${title} ${prompt}`.toLowerCase();
  const hasSecurity = /(auth|jwt|oauth|token|hipaa|soc2|pii|secret|key|revoke|permission|rbac)/.test(lower);
  const hasDbRisk = /(postgres|mysql|migration|rollback|replica|schema|backfill|clickhouse|redis|lock|pool|queue)/.test(lower);
  const hasLatency = /(latency|p99|p95|timeout|spike|sub-second|slow|cpu|oom|memory|throughput|scale)/.test(lower);
  const hasDeadline = /(friday|deadline|urgent|tomorrow|arr|renewal|audit|sev-1|sev-2|outage|incident)/.test(lower);

  const actions = template.actionChoices;
  const snippet = title.slice(0, 56);

  const openaiAnalysis = adjustForPosture(
    {
      verdict: hasDbRisk || hasLatency ? "CAUTION" : "APPROVE",
      actionLabel: hasDbRisk || hasLatency ? actions[1] : actions[0],
      confidence: 84,
      headline: `Staged execution recommended for "${snippet}" with explicit telemetry gates.`,
      arguments: [
        hasLatency
          ? "Latency/capacity metrics in the brief indicate saturation risk unless load is bounded before cutover."
          : "Primary technical path appears tractable if scoped to incremental milestones with clear SLO thresholds.",
        hasDbRisk
          ? "Stateful data/schema operations require a verified dry-run rollback before production execution."
          : "Keep rollout reversible via feature flag or dual-path routing to cap customer blast radius.",
        "Define quantitative go/no-go metrics (error budget, p99 ceiling, owner sign-off) prior to execution.",
      ],
      uniqueRisk: {
        title: hasDbRisk
          ? "Stateful migration or cache-invalidation drift lacks verified rollback rehearsal"
          : "Missing quantitative rollback trigger allows silent partial degradation",
        severity: hasDbRisk ? "HIGH" : "MEDIUM",
        category: hasDbRisk ? "ROLLBACK" : "RELIABILITY",
        mitigation: "Document automated abort thresholds and test revert path in staging first.",
      },
      nextStep: "Define hard abort SLOs and run a 5% progressive canary before full rollout.",
    },
    posture
  );

  const geminiAnalysis = adjustForPosture(
    {
      verdict: hasDeadline && !hasSecurity ? "APPROVE" : "CAUTION",
      actionLabel: hasDeadline && !hasSecurity ? actions[0] : actions[1],
      confidence: 81,
      headline: `Isolate highest-leverage deliverable in "${snippet}" while capping operational blast radius.`,
      arguments: [
        hasDeadline
          ? "Schedule pressure favors shipping a narrow, verifiable phase-1 slice rather than a big-bang cutover."
          : "Decoupling critical-path changes from secondary enhancements sharply reduces coordination overhead.",
        hasLatency
          ? "Add backpressure/concurrency limits to prevent cascading retries across downstream dependencies."
          : "Instrument per-endpoint latency and error budgets before expanding traffic beyond initial cohort.",
        "Capture open specification ambiguities upfront so engineering does not absorb hidden scope creep.",
      ],
      uniqueRisk: {
        title: hasLatency
          ? "Unbounded retry or fan-out bursts can trigger downstream cost and latency amplification"
          : "Uncapped concurrency or burst traffic edge cases absent from current scope",
        severity: "MEDIUM",
        category: hasLatency ? "LATENCY" : "COST",
        mitigation: "Enforce per-tenant rate ceilings and circuit breakers before opening full traffic.",
      },
      nextStep: "Split critical-path rollout from secondary work and gate with per-tenant limits.",
    },
    posture
  );

  const anthropicAnalysis = adjustForPosture(
    {
      verdict: hasSecurity || (hasDbRisk && hasDeadline) ? "BLOCK" : "CAUTION",
      actionLabel: hasSecurity || (hasDbRisk && hasDeadline) ? actions[2] : actions[1],
      confidence: 88,
      headline: hasSecurity
        ? `Hold "${snippet}" until security, revocation, and compliance invariants are explicitly verified.`
        : `Verify failure-mode assumptions in "${snippet}" before committing irreversible production changes.`,
      arguments: [
        hasSecurity
          ? "Security/auth/compliance surface area cannot rely on optimistic timelines without formal threat checks."
          : "Tightly coupled assumptions in the prompt hide second-order failure modes under partial outage.",
        hasDbRisk
          ? "Data integrity and idempotency guarantees must be proven end-to-end before cutover."
          : "Confirm exact ownership and escalation path if customer-visible errors appear post-deploy.",
        "Resolve dissenting risk flags with the tech lead before converting this briefing into production action.",
      ],
      uniqueRisk: {
        title: hasSecurity
          ? "Missing explicit security revocation / compliance boundary exposes production tenant data"
          : "Idempotency and partial-failure recovery semantics are underspecified in the brief",
        severity: "HIGH",
        category: hasSecurity ? "SECURITY" : "DATA_INTEGRITY",
        mitigation: hasSecurity
          ? "Complete security/compliance sign-off and emergency kill-switch verification prior to launch."
          : "Write explicit idempotency key and partial-retry recovery spec before implementation.",
      },
      nextStep: hasSecurity
        ? "Block production launch until security/compliance invariant checklist is signed off."
        : "Resolve idempotency & partial-failure spec gap with system owner prior to execution.",
    },
    posture
  );

  const byId = {
    openai: { latencyMs: 584, analysis: openaiAnalysis },
    gemini: { latencyMs: 462, analysis: geminiAnalysis },
    anthropic: { latencyMs: 719, analysis: anthropicAnalysis },
  };

  return modelsConfig.map((cfg) => ({
    providerId: cfg.providerId,
    providerName: cfg.providerName,
    accent: cfg.accent,
    model: cfg.model,
    status: "ok",
    mode: "local-preview",
    latencyMs: byId[cfg.providerId].latencyMs,
    usage: { inputTokens: Math.min(480, Math.round(prompt.length / 4) + 120), outputTokens: 276 },
    analysis: byId[cfg.providerId].analysis,
  }));
}
