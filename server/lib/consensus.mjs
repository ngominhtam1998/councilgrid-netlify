const VERDICT_RANK = Object.freeze({
  APPROVE: 0,
  CAUTION: 1,
  BLOCK: 2,
});

const SEVERITY_RANK = Object.freeze({
  HIGH: 3,
  MEDIUM: 2,
  LOW: 1,
});

const STOP_WORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "into", "when", "your",
  "will", "without", "after", "before", "over", "under", "during", "only",
  "must", "could", "would", "should", "have", "been", "being", "than", "then",
  "risk", "issue", "model", "system", "service", "production", "change", "data",
]);

function tokenizeRisk(text) {
  return new Set(
    String(text || "")
      .toLowerCase()
      .replace(/[^a-z0-9\s-]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length >= 3 && !STOP_WORDS.has(w))
  );
}

function jaccardSimilarity(setA, setB) {
  if (!setA.size || !setB.size) return 0;
  let intersection = 0;
  for (const token of setA) {
    if (setB.has(token)) intersection += 1;
  }
  const union = setA.size + setB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

/**
 * Compute consensus classification, dissent delta, and Blind-Spot Matrix
 * across active (2–3) frontier model evaluations.
 */
export function analyzeConsensus(modelResults) {
  const active = modelResults.filter((m) => m.status === "ok" && m.analysis);
  const failed = modelResults.filter((m) => m.status !== "ok");
  const totalModels = modelResults.length;

  if (active.length === 0) {
    return {
      status: "UNAVAILABLE",
      code: "NO_QUORUM",
      label: "NO QUORUM (0/3)",
      majorityVerdict: "BLOCK",
      consensusScore: 0,
      averageConfidence: 0,
      quorum: { active: 0, total: totalModels },
      voteCounts: { APPROVE: 0, CAUTION: 0, BLOCK: 0 },
      dissenters: [],
      blindSpots: [],
      soleCatchCount: 0,
      recommendedAction: "Retry once AI Gateway providers respond or verify deployment health.",
    };
  }

  const voteCounts = { APPROVE: 0, CAUTION: 0, BLOCK: 0 };
  for (const m of active) {
    const v = m.analysis.verdict;
    if (voteCounts[v] !== undefined) voteCounts[v] += 1;
  }

  const sortedVotes = Object.entries(voteCounts)
    .filter(([, count]) => count > 0)
    .sort((a, b) => b[1] - a[1] || VERDICT_RANK[b[0]] - VERDICT_RANK[a[0]]);

  const [topVerdict, topCount] = sortedVotes[0];
  const avgConfidence = Math.round(
    active.reduce((sum, m) => sum + (Number(m.analysis.confidence) || 70), 0) / active.length
  );

  let status;
  let code;
  let label;
  let majorityVerdict = topVerdict;
  let consensusScore;

  if (topCount === active.length) {
    status = "UNANIMOUS";
    code = `${active.length}-0`;
    label = `UNANIMOUS · ${topVerdict} (${active.length}–0)`;
    consensusScore = Math.min(99, Math.round(78 + avgConfidence * 0.21));
  } else if (topCount >= 2) {
    status = "SPLIT";
    code = `${topCount}-${active.length - topCount}`;
    const minorityVerdict = sortedVotes[1]?.[0] || "CAUTION";
    label = `SPLIT ${topCount}–${active.length - topCount} · ${topVerdict} vs ${minorityVerdict}`;
    const spreadPenalty = Math.abs(VERDICT_RANK[topVerdict] - VERDICT_RANK[minorityVerdict]) * 8;
    consensusScore = Math.max(42, Math.min(78, Math.round(68 - spreadPenalty + (avgConfidence - 70) * 0.25)));
  } else {
    status = "CONTESTED";
    code = active.length === 3 ? "1-1-1" : "1-1";
    majorityVerdict = "CAUTION";
    label = active.length === 3
      ? "CONTESTED 1–1–1 · ESCALATE TO LEAD"
      : `CONTESTED 1–1 · ${sortedVotes.map(([v]) => v).join(" vs ")}`;
    consensusScore = Math.max(18, Math.min(41, Math.round(30 + (avgConfidence - 75) * 0.2)));
  }

  const dissenters = active
    .filter((m) => status !== "UNANIMOUS" && (status === "CONTESTED" || m.analysis.verdict !== majorityVerdict))
    .map((m) => ({
      providerId: m.providerId,
      providerName: m.providerName,
      model: m.model,
      verdict: m.analysis.verdict,
      actionLabel: m.analysis.actionLabel,
      direction:
        VERDICT_RANK[m.analysis.verdict] > VERDICT_RANK[majorityVerdict]
          ? "STRICTER"
          : VERDICT_RANK[m.analysis.verdict] < VERDICT_RANK[majorityVerdict]
          ? "MORE_PERMISSIVE"
          : "DIVERGENT",
      headline: m.analysis.headline,
      riskTitle: m.analysis.uniqueRisk?.title || "",
    }));

  // Cluster uniqueRisk entries across active models to pinpoint SOLE CATCH blind spots
  const clusters = [];
  for (const m of active) {
    const risk = m.analysis.uniqueRisk;
    if (!risk || !risk.title) continue;

    const tokens = tokenizeRisk(`${risk.title} ${risk.mitigation || ""}`);
    let matchedCluster = null;

    for (const cluster of clusters) {
      const sameCategory = cluster.category === risk.category;
      const sim = jaccardSimilarity(cluster.tokens, tokens);
      if ((sameCategory && sim >= 0.24) || sim >= 0.42) {
        matchedCluster = cluster;
        break;
      }
    }

    if (matchedCluster) {
      matchedCluster.caughtBy.push({
        providerId: m.providerId,
        providerName: m.providerName,
        model: m.model,
      });
      for (const t of tokens) matchedCluster.tokens.add(t);
      if ((SEVERITY_RANK[risk.severity] || 1) > (SEVERITY_RANK[matchedCluster.severity] || 1)) {
        matchedCluster.severity = risk.severity;
      }
    } else {
      clusters.push({
        id: `risk-${clusters.length + 1}`,
        title: risk.title,
        category: risk.category || "RELIABILITY",
        severity: risk.severity || "MEDIUM",
        mitigation: risk.mitigation || m.analysis.nextStep || "",
        tokens,
        caughtBy: [
          {
            providerId: m.providerId,
            providerName: m.providerName,
            model: m.model,
          },
        ],
      });
    }
  }

  const blindSpots = clusters
    .map((cluster) => {
      const count = cluster.caughtBy.length;
      const missedBy = active
        .filter((m) => !cluster.caughtBy.some((c) => c.providerId === m.providerId))
        .map((m) => m.providerName);

      let signalType = "SOLE_CATCH";
      let signalLabel = `SOLE CATCH (1/${active.length})`;
      if (count === active.length && active.length > 1) {
        signalType = "CORROBORATED";
        signalLabel = `CORROBORATED (${count}/${active.length})`;
      } else if (count >= 2) {
        signalType = "SHARED";
        signalLabel = `SHARED (${count}/${active.length})`;
      }

      return {
        id: cluster.id,
        title: cluster.title,
        category: cluster.category,
        severity: cluster.severity,
        mitigation: cluster.mitigation,
        signalType,
        signalLabel,
        caughtBy: cluster.caughtBy,
        missedBy,
      };
    })
    .sort((a, b) => {
      // Prioritize SOLE_CATCH first, then highest severity
      const soleDiff = (a.signalType === "SOLE_CATCH" ? 0 : 1) - (b.signalType === "SOLE_CATCH" ? 0 : 1);
      if (soleDiff !== 0) return soleDiff;
      return (SEVERITY_RANK[b.severity] || 0) - (SEVERITY_RANK[a.severity] || 0);
    });

  const soleCatchCount = blindSpots.filter((b) => b.signalType === "SOLE_CATCH").length;

  // Synthesize concrete recommended next action
  const strictestModel = [...active].sort(
    (a, b) =>
      VERDICT_RANK[b.analysis.verdict] - VERDICT_RANK[a.analysis.verdict] ||
      (b.analysis.confidence || 0) - (a.analysis.confidence || 0)
  )[0];
  const recommendedAction =
    status === "UNANIMOUS"
      ? active[0].analysis.nextStep
      : `Resolve ${soleCatchCount > 0 ? `${soleCatchCount} sole-catch blind spot(s)` : "split dissent"} before finalizing — lead check: ${strictestModel.analysis.nextStep}`;

  return {
    status,
    code,
    label,
    majorityVerdict,
    consensusScore,
    averageConfidence: avgConfidence,
    quorum: {
      active: active.length,
      total: totalModels,
      degradedProviders: failed.map((f) => f.providerName),
    },
    voteCounts,
    dissenters,
    blindSpots,
    soleCatchCount,
    recommendedAction,
  };
}

/**
 * Generate ready-to-paste Decision Records in ADR Markdown, Slack, and Jira formats.
 */
export function buildDecisionExports({ title, templateLabel, posture, modeLabel, createdAt, models, consensus }) {
  const isoDate = (createdAt || new Date().toISOString()).slice(0, 10);
  const activeModels = models.filter((m) => m.status === "ok" && m.analysis);

  const modelRows = models
    .map((m) => {
      if (m.status !== "ok" || !m.analysis) {
        return `| ${m.providerName} (\`${m.model}\`) | DEGRADED | — | ${m.latencyMs}ms | ${m.error || "Timeout"} |`;
      }
      return `| ${m.providerName} (\`${m.model}\`) | **${m.analysis.verdict}** (${m.analysis.actionLabel}) | ${m.analysis.confidence}% | ${m.latencyMs}ms | ${m.analysis.headline} |`;
    })
    .join("\n");

  const blindSpotMd = consensus.blindSpots.length
    ? consensus.blindSpots
        .map(
          (b) =>
            `- **[${b.signalLabel} · ${b.severity} · ${b.category}]** ${b.title} *(flagged by ${b.caughtBy
              .map((c) => c.providerName)
              .join(", ")})*\n  - **Mitigation:** ${b.mitigation}`
        )
        .join("\n")
    : "- No divergent risks identified across active quorum.";

  const adrMarkdown = [
    `# ADR: ${title}`,
    ``,
    `- **Date:** ${isoDate}`,
    `- **Workflow:** ${templateLabel} · **Risk Posture:** ${posture.toUpperCase()}`,
    `- **Council Consensus:** ${consensus.label} (${consensus.consensusScore}% alignment · Quorum ${consensus.quorum.active}/${consensus.quorum.total})`,
    `- **Routing:** ${modeLabel}`,
    ``,
    `## 1. Multi-Model Verdict Matrix`,
    ``,
    `| Provider & Model | Verdict | Confidence | Latency | Executive Assessment |`,
    `|---|---|---:|---:|---|`,
    modelRows,
    ``,
    `## 2. Blind-Spot & Dissent Audit`,
    ``,
    blindSpotMd,
    ``,
    `## 3. Recommended Decision & Next Action`,
    ``,
    `> ${consensus.recommendedAction}`,
    ``,
    `---`,
    `*Generated by CouncilGrid · Zero-Key 3-Model Consensus via Netlify AI Gateway*`,
  ].join("\n");

  const slackLines = [
    `*COUNCILGRID DECISION // ${title}*`,
    `• *Consensus:* \`${consensus.label}\` (${consensus.consensusScore}% alignment · ${consensus.quorum.active}/${consensus.quorum.total} models)`,
    ...activeModels.map(
      (m) =>
        `• *${m.providerName}* (\`${m.model}\`, ${m.latencyMs}ms): *[${m.analysis.verdict} / ${m.analysis.actionLabel}]* ${m.analysis.headline}`
    ),
    consensus.blindSpots[0]
      ? `• *Top Blind Spot (${consensus.blindSpots[0].signalLabel}):* ${consensus.blindSpots[0].title} -> _${consensus.blindSpots[0].mitigation}_`
      : `• *Blind Spots:* None isolated`,
    `• *Next Action:* ${consensus.recommendedAction}`,
  ].join("\n");

  const jiraLines = [
    `h2. Decision Record: ${title}`,
    `*Workflow:* ${templateLabel} | *Consensus:* ${consensus.label} (${consensus.consensusScore}%) | *Date:* ${isoDate}`,
    ``,
    `h3. Provider Votes`,
    ...activeModels.map(
      (m) =>
        `* *${m.providerName} (${m.model}):* {{${m.analysis.verdict} / ${m.analysis.actionLabel}}} (${m.analysis.confidence}% conf) — ${m.analysis.headline}`
    ),
    ``,
    `h3. Risk Mitigation Checklist`,
    ...consensus.blindSpots.map(
      (b) => `* [ ] [${b.signalLabel} | ${b.severity}] ${b.title} — _${b.mitigation}_`
    ),
    ``,
    `h3. Immediate Owner Action`,
    `# ${consensus.recommendedAction}`,
  ].join("\n");

  return {
    adrMarkdown,
    slackSummary: slackLines,
    jiraMarkdown: jiraLines,
  };
}
