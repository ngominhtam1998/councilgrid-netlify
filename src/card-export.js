/**
 * Pure Canvas 2D 1200x630 Executive Decision Card PNG generator.
 * Matches CouncilGrid's Swiss Architectural Engineering Studio palette with zero external dependencies.
 */

const CARD_W = 1200;
const CARD_H = 630;

const VERDICT_COLORS = {
  APPROVE: { fg: "#047857", bg: "#ECFDF5", border: "#A7F3D0" },
  CAUTION: { fg: "#B45309", bg: "#FFFBEB", border: "#FDE68A" },
  BLOCK: { fg: "#B91C1C", bg: "#FEF2F2", border: "#FECACA" },
};

const CONSENSUS_COLORS = {
  UNANIMOUS: { fg: "#047857", bg: "#ECFDF5", border: "#A7F3D0" },
  SPLIT: { fg: "#B45309", bg: "#FFFBEB", border: "#FDE68A" },
  CONTESTED: { fg: "#B91C1C", bg: "#FEF2F2", border: "#FECACA" },
  UNAVAILABLE: { fg: "#4B5563", bg: "#F3F4F6", border: "#D1D5DB" },
};

function drawRoundedRect(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function wrapLines(ctx, text, maxWidth, maxLines) {
  const words = String(text || "").trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [""];

  const lines = [];
  let current = "";

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word;
      if (lines.length === maxLines - 1) break;
    }
  }

  if (lines.length < maxLines && current) {
    lines.push(current);
  }

  // Clamp last line with ellipsis if words remain or last line exceeds width
  const usedWords = lines.join(" ").split(/\s+/).length;
  const lastIdx = lines.length - 1;
  let last = lines[lastIdx] || "";
  const needsEllipsis = usedWords < words.length || ctx.measureText(last).width > maxWidth;

  if (needsEllipsis) {
    while (last.length > 4 && ctx.measureText(`${last}...`).width > maxWidth) {
      last = last.slice(0, -1).trimEnd();
    }
    lines[lastIdx] = `${last.replace(/[.,;:\-\s]+$/, "")}...`;
  }

  return lines.slice(0, maxLines);
}

function drawPill(ctx, { x, y, text, fg, bg, border, font = "600 12px 'Segoe UI', system-ui, sans-serif", padX = 10, height = 24 }) {
  ctx.save();
  ctx.font = font;
  const textW = Math.ceil(ctx.measureText(text).width);
  const w = textW + padX * 2;
  drawRoundedRect(ctx, x, y, w, height, 4);
  ctx.fillStyle = bg;
  ctx.fill();
  ctx.strokeStyle = border;
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.fillStyle = fg;
  ctx.textBaseline = "middle";
  ctx.fillText(text, x + padX, y + height / 2 + 0.5);
  ctx.restore();
  return w;
}

export function renderExecutiveCardCanvas(canvas, decision) {
  canvas.width = CARD_W;
  canvas.height = CARD_H;
  const ctx = canvas.getContext("2d");

  // 1. Swiss warm-stone background + subtle blueprint dot grid
  ctx.fillStyle = "#F4F5F7";
  ctx.fillRect(0, 0, CARD_W, CARD_H);

  ctx.fillStyle = "#D4D8E1";
  for (let gx = 24; gx < CARD_W; gx += 24) {
    for (let gy = 24; gy < CARD_H; gy += 24) {
      ctx.fillRect(gx, gy, 1.5, 1.5);
    }
  }

  // Outer architectural frame
  drawRoundedRect(ctx, 20, 20, CARD_W - 40, CARD_H - 40, 6);
  ctx.fillStyle = "#FFFFFF";
  ctx.fill();
  ctx.strokeStyle = "#CBD2DC";
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // 2. Top Obsidian Instrument Bar
  ctx.save();
  drawRoundedRect(ctx, 20, 20, CARD_W - 40, 58, 6);
  ctx.clip();
  ctx.fillStyle = "#111827";
  ctx.fillRect(20, 20, CARD_W - 40, 58);
  ctx.restore();

  // Geometric 3-node logo mark
  const lx = 44;
  const ly = 36;
  ctx.strokeStyle = "#6B7280";
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  ctx.moveTo(lx + 11, ly + 3);
  ctx.lineTo(lx + 3, ly + 21);
  ctx.lineTo(lx + 19, ly + 21);
  ctx.closePath();
  ctx.stroke();

  const drawDot = (cx, cy, r, fill) => {
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
  };
  drawDot(lx + 11, ly + 3, 3.2, "#2563EB");
  drawDot(lx + 3, ly + 21, 3.2, "#059669");
  drawDot(lx + 19, ly + 21, 3.2, "#D97706");
  drawDot(lx + 11, ly + 15, 2.5, "#FFFFFF");

  ctx.fillStyle = "#FFFFFF";
  ctx.font = "700 17px 'Segoe UI', system-ui, sans-serif";
  ctx.textBaseline = "middle";
  ctx.fillText("COUNCILGRID", 76, 49);

  ctx.fillStyle = "#9CA3AF";
  ctx.font = "600 12px Consolas, 'Courier New', monospace";
  ctx.fillText("// EXECUTIVE DECISION RECORD", 206, 49);

  // Mode badge on right of obsidian header
  const isLive = decision.mode === "live-gateway";
  const badgeText = isLive
    ? "NETLIFY AI GATEWAY · LIVE 3-MODEL"
    : "LOCAL PREVIEW · OFFLINE REPLAY";
  ctx.font = "700 11px Consolas, 'Courier New', monospace";
  const badgeW = Math.ceil(ctx.measureText(badgeText).width) + 28;
  drawRoundedRect(ctx, CARD_W - 42 - badgeW, 36, badgeW, 26, 4);
  ctx.fillStyle = isLive ? "#064E3B" : "#374151";
  ctx.fill();
  ctx.strokeStyle = isLive ? "#10B981" : "#6B7280";
  ctx.lineWidth = 1;
  ctx.stroke();
  drawDot(CARD_W - 42 - badgeW + 12, 49, 3.5, isLive ? "#34D399" : "#FBBF24");
  ctx.fillStyle = "#F9FAFB";
  ctx.fillText(badgeText, CARD_W - 42 - badgeW + 21, 49);

  // 3. Decision Title + Consensus Stamp Band
  const consensus = decision.consensus || {};
  const cStyle = CONSENSUS_COLORS[consensus.status] || CONSENSUS_COLORS.SPLIT;

  // Template + Posture eyebrow
  ctx.fillStyle = "#4B5563";
  ctx.font = "700 11px Consolas, 'Courier New', monospace";
  const eyebrow = `${(decision.input?.templateCode || "01")} · ${(decision.input?.templateLabel || "WORKFLOW").toUpperCase()}  |  POSTURE: ${(decision.input?.posture || "balanced").toUpperCase()}`;
  ctx.fillText(eyebrow, 44, 102);

  // Decision Title
  ctx.fillStyle = "#111827";
  ctx.font = "700 24px 'Segoe UI', system-ui, sans-serif";
  const titleLines = wrapLines(ctx, decision.input?.title || "Engineering Decision Record", 720, 2);
  titleLines.forEach((line, i) => {
    ctx.fillText(line, 44, 130 + i * 28);
  });

  // Right Consensus Summary Box
  drawRoundedRect(ctx, 796, 92, 360, 76, 5);
  ctx.fillStyle = cStyle.bg;
  ctx.fill();
  ctx.strokeStyle = cStyle.border;
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = cStyle.fg;
  ctx.font = "700 11px Consolas, 'Courier New', monospace";
  ctx.fillText("COUNCIL CONSENSUS", 812, 111);

  const verdictLabel = consensus.label || "SPLIT 2–1";
  let consensusFontSize = 18;
  ctx.font = `700 ${consensusFontSize}px 'Segoe UI', system-ui, sans-serif`;
  while (consensusFontSize > 13 && ctx.measureText(verdictLabel).width > 328) {
    consensusFontSize -= 1;
    ctx.font = `700 ${consensusFontSize}px 'Segoe UI', system-ui, sans-serif`;
  }
  ctx.fillText(verdictLabel, 812, 135);

  ctx.fillStyle = "#374151";
  ctx.font = "600 12px Consolas, 'Courier New', monospace";
  const metaLine = `ALIGNMENT ${consensus.consensusScore ?? 0}%  ·  QUORUM ${consensus.quorum?.active ?? 0}/${consensus.quorum?.total ?? 3}  ·  ${decision.wallClockMs ?? 0}ms`;
  ctx.fillText(metaLine, 812, 156);

  // Hairline divider
  ctx.strokeStyle = "#E5E7EB";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(44, 182);
  ctx.lineTo(CARD_W - 44, 182);
  ctx.stroke();

  // 4. Three Frontier Model Cards (side-by-side)
  const models = (decision.models || []).slice(0, 3);
  const cardGap = 16;
  const cardW = Math.floor((CARD_W - 88 - cardGap * 2) / 3);
  const cardY = 196;
  const cardH = 230;

  models.forEach((m, idx) => {
    const cx = 44 + idx * (cardW + cardGap);

    drawRoundedRect(ctx, cx, cardY, cardW, cardH, 5);
    ctx.fillStyle = "#FAFAFB";
    ctx.fill();
    ctx.strokeStyle = "#D8DCE3";
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // 4px top accent bar
    ctx.fillStyle = m.accent || "#2563EB";
    ctx.fillRect(cx + 1, cardY + 1, cardW - 2, 4);

    // Provider Name + Model ID
    ctx.fillStyle = "#111827";
    ctx.font = "700 14px 'Segoe UI', system-ui, sans-serif";
    ctx.fillText(m.providerName || "Provider", cx + 14, cardY + 24);

    ctx.fillStyle = "#6B7280";
    ctx.font = "600 11px Consolas, 'Courier New', monospace";
    ctx.fillText(m.model || "model", cx + 14, cardY + 42);

    // Latency top-right
    const latText = `${m.latencyMs ?? 0}ms`;
    ctx.textAlign = "right";
    ctx.fillStyle = "#4B5563";
    ctx.fillText(latText, cx + cardW - 14, cardY + 24);
    ctx.textAlign = "left";

    if (m.status !== "ok" || !m.analysis) {
      drawPill(ctx, {
        x: cx + 14,
        y: cardY + 60,
        text: "DEGRADED / TIMEOUT",
        fg: "#B91C1C",
        bg: "#FEF2F2",
        border: "#FECACA",
      });
      ctx.fillStyle = "#4B5563";
      ctx.font = "400 13px 'Segoe UI', system-ui, sans-serif";
      const errLines = wrapLines(ctx, m.error || "Provider unavailable", cardW - 28, 3);
      errLines.forEach((line, li) => ctx.fillText(line, cx + 14, cardY + 106 + li * 20));
      return;
    }

    const a = m.analysis;
    const vStyle = VERDICT_COLORS[a.verdict] || VERDICT_COLORS.CAUTION;
    const badgeLabel = a.verdict === a.actionLabel ? a.verdict : `${a.verdict} · ${a.actionLabel}`;
    const pillW = drawPill(ctx, {
      x: cx + 14,
      y: cardY + 58,
      text: badgeLabel,
      fg: vStyle.fg,
      bg: vStyle.bg,
      border: vStyle.border,
      font: "700 11px Consolas, 'Courier New', monospace",
    });

    // Confidence readout next to pill
    ctx.fillStyle = "#374151";
    ctx.font = "700 11px Consolas, 'Courier New', monospace";
    ctx.fillText(`CONF ${a.confidence}%`, cx + 14 + pillW + 10, cardY + 70);

    // Headline (wrapped max 3 lines)
    ctx.fillStyle = "#111827";
    ctx.font = "600 13px 'Segoe UI', system-ui, sans-serif";
    const headLines = wrapLines(ctx, a.headline, cardW - 28, 3);
    headLines.forEach((line, li) => {
      ctx.fillText(line, cx + 14, cardY + 98 + li * 17);
    });

    // Unique risk micro-box at card bottom (3 clean lines, zero awkward truncation)
    drawRoundedRect(ctx, cx + 12, cardY + 150, cardW - 24, 68, 4);
    ctx.fillStyle = "#FFFFFF";
    ctx.fill();
    ctx.strokeStyle = "#E5E7EB";
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = m.accent || "#2563EB";
    ctx.font = "700 10px Consolas, 'Courier New', monospace";
    ctx.fillText(`FLAGGED RISK · ${a.uniqueRisk?.category || "RISK"}`, cx + 20, cardY + 164);

    ctx.fillStyle = "#374151";
    ctx.font = "500 11px 'Segoe UI', system-ui, sans-serif";
    const riskLines = wrapLines(ctx, a.uniqueRisk?.title || "", cardW - 40, 3);
    riskLines.forEach((line, li) => {
      ctx.fillText(line, cx + 20, cardY + 180 + li * 13.5);
    });
  });

  // 5. Blind-Spot Callout Strip
  const topBlindSpot = consensus.blindSpots?.[0];
  const bsY = 442;
  const bsH = 104;
  drawRoundedRect(ctx, 44, bsY, CARD_W - 88, bsH, 5);
  ctx.fillStyle = topBlindSpot?.signalType === "SOLE_CATCH" ? "#FEF2F2" : "#F8FAFC";
  ctx.fill();
  ctx.strokeStyle = topBlindSpot?.signalType === "SOLE_CATCH" ? "#FCA5A5" : "#CBD5E1";
  ctx.lineWidth = 1.4;
  ctx.stroke();

  // Left vertical signal bar
  ctx.fillStyle = topBlindSpot?.signalType === "SOLE_CATCH" ? "#DC2626" : "#2563EB";
  ctx.fillRect(45, bsY + 1, 5, bsH - 2);

  if (topBlindSpot) {
    const signalW = drawPill(ctx, {
      x: 62,
      y: bsY + 14,
      text: `${topBlindSpot.signalLabel} · ${topBlindSpot.severity}`,
      fg: "#FFFFFF",
      bg: topBlindSpot.signalType === "SOLE_CATCH" ? "#DC2626" : "#111827",
      border: topBlindSpot.signalType === "SOLE_CATCH" ? "#B91C1C" : "#111827",
      font: "700 11px Consolas, 'Courier New', monospace",
      height: 22,
    });

    const catchers = topBlindSpot.caughtBy.map((c) => c.providerName).join(", ");
    ctx.fillStyle = "#7F1D1D";
    ctx.font = "700 11px Consolas, 'Courier New', monospace";
    ctx.fillText(`CAUGHT BY ${catchers.toUpperCase()}`, 62 + signalW + 12, bsY + 25);

    ctx.fillStyle = "#111827";
    ctx.font = "700 15.5px 'Segoe UI', system-ui, sans-serif";
    const bsTitle = wrapLines(ctx, topBlindSpot.title, CARD_W - 140, 1)[0];
    ctx.fillText(bsTitle, 62, bsY + 56);

    ctx.fillStyle = "#374151";
    ctx.font = "500 13px 'Segoe UI', system-ui, sans-serif";
    const bsMit = wrapLines(ctx, `Mitigation: ${topBlindSpot.mitigation}`, CARD_W - 140, 1)[0];
    ctx.fillText(bsMit, 62, bsY + 82);
  } else {
    ctx.fillStyle = "#111827";
    ctx.font = "700 15px 'Segoe UI', system-ui, sans-serif";
    ctx.fillText("Recommended Next Action", 62, bsY + 34);
    ctx.fillStyle = "#374151";
    ctx.font = "500 13.5px 'Segoe UI', system-ui, sans-serif";
    const recLines = wrapLines(ctx, consensus.recommendedAction || "", CARD_W - 140, 2);
    recLines.forEach((l, i) => ctx.fillText(l, 62, bsY + 60 + i * 20));
  }

  // 6. Footer Bar
  ctx.strokeStyle = "#E5E7EB";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(44, 562);
  ctx.lineTo(CARD_W - 44, 562);
  ctx.stroke();

  ctx.fillStyle = "#4B5563";
  ctx.font = "600 11.5px Consolas, 'Courier New', monospace";
  ctx.fillText("POWERED BY NETLIFY AI GATEWAY  ·  ZERO-KEY 3-MODEL PARALLEL ROUTING (OPENAI + GEMINI + ANTHROPIC)", 44, 586);

  const dateStamp = (decision.createdAt || new Date().toISOString()).slice(0, 10);
  ctx.textAlign = "right";
  ctx.fillStyle = "#111827";
  ctx.fillText(`1200×630 DECISION CARD  ·  ${dateStamp}`, CARD_W - 44, 586);
  ctx.textAlign = "left";

  return canvas;
}
