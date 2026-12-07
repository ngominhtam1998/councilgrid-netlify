# CouncilGrid

**Multi-Model Engineering Decision Desk powered by [Netlify AI Gateway](https://docs.netlify.com/build/ai-gateway/overview/).**

> Query **OpenAI (`gpt-5.4-nano`)**, **Google Gemini (`gemini-3.5-flash-lite`)**, and **Anthropic (`claude-haiku-5-5`)** side-by-side in **one zero-key parallel Netlify Function call** — exposing consensus, dissents, and exact **Sole-Catch Blind Spots** missed by the majority.

[![License: MIT](https://img.shields.io/badge/License-MIT-111827.svg)](./LICENSE)
[![Runtime: Node 24 ESM](https://img.shields.io/badge/Runtime-Node%2024%20ESM-2563EB.svg)](#architecture)
[![Dependencies: Zero](https://img.shields.io/badge/Runtime%20Deps-0%20packages-059669.svg)](#architecture)
[![Tests: 21/21 Pass](https://img.shields.io/badge/Tests-21%2F21%20PASS-059669.svg)](#testing--visual-qa)

---

## Why Only Netlify AI Gateway Makes This Effortless

Normally, building a work tool that queries OpenAI, Google Gemini, and Anthropic side-by-side requires **3 separate vendor accounts, 3 billing cards, and 3 secret API keys** rotated across environments.

With **Netlify AI Gateway**, `CouncilGrid` requires **zero user API keys**:
- After the first `netlify deploy --prod`, Netlify automatically injects `OPENAI_BASE_URL` + `OPENAI_API_KEY`, `GOOGLE_GEMINI_BASE_URL` + `GEMINI_API_KEY`, `ANTHROPIC_BASE_URL` + `ANTHROPIC_API_KEY`, and `NETLIFY_AI_GATEWAY_URL` + `NETLIFY_AI_GATEWAY_KEY` directly into Netlify Functions at request time.
- One `POST /api/council` call fans out in parallel via native `fetch()` (`Promise.all`) to all 3 frontier models using zero external npm dependencies.
- Built-in **Credit-Guard controls** (`900` max output tokens/model, `1,800`-char prompt cap, `12 req / 10 min` per-IP sliding-window rate limiter, and zero-credit initial preview load) protect Netlify's free 300 monthly credits against bots and traffic spikes.

---

## Visual Tour

### 1. Swiss Architectural Precision Desk (`1440×900`)
![CouncilGrid Hero Desk](./docs/screenshots/01-desktop-hero.png)

### 2. Active 3-Model Deliberation, Dissent & Sole-Catch Blind-Spot Radar
![Active 3-Model Consensus and Blind-Spot Matrix](./docs/screenshots/02-desktop-consensus-split.png)

### 3. Live Netlify AI Gateway Telemetry Drawer (`GET /api/gateway-status`)
![AI Gateway Telemetry Drawer](./docs/screenshots/03-desktop-gateway-drawer.png)

### 4. One-Click `1200×630` Executive Decision Card PNG (Pure Canvas 2D)
![Exported 1200x630 Executive Decision Card PNG](./docs/screenshots/04-executive-card-1200x630.png)

### 5. Mobile Responsive Layout (`390×844`, `0px` Overflow)
<img src="./docs/screenshots/05-mobile-390x844.png" alt="Mobile 390x844 layout" width="320" />

---

## Core Work Tool Capabilities

1. **4 High-Utility Engineering Templates (1-Click Load + Custom Input):**
   - `01` **Production Incident Triage** — root cause, blast radius, `ROLLBACK` / `HOTFIX` / `MITIGATE`
   - `02` **Architecture / RFC Trade-off Review** — latency, operational cost, failure modes, `PROCEED` / `REVISE` / `HOLD`
   - `03` **PR / Release Go-No-Go Gate** — independent `SHIP` / `HOLD` / `BLOCK` readiness vote
   - `04` **Customer Escalation & Spec Clarity** — hidden SLA impossibilities, compliance scope, `PROCEED` / `CLARIFY` / `ESCALATE`
2. **Team Risk Posture Rocker:** Switch between `Balanced`, `Strict Prod`, and `Velocity` to calibrate all 3 models simultaneously.
3. **Consensus Meter & Blind-Spot Radar:**
   - Computes `UNANIMOUS (3–0)`, `SPLIT (2–1)`, or `CONTESTED (1–1–1)` with alignment score and named dissenter direction.
   - Clusters risks across models via category + Jaccard keyword similarity to isolate **`SOLE CATCH (1/3)`** blind spots caught by only 1 frontier provider and missed by the other 2.
   - Graceful **2/3 Quorum Resilience**: if 1 provider times out or returns 5xx, CouncilGrid still returns full consensus across the healthy models and marks the degraded provider transparently.
4. **Instant Team Artifacts:**
   - Copy-paste **ADR Markdown**, **Slack Summary**, and **Jira Ticket** tabs.
   - Pure Canvas 2D **`1200×630` Executive Decision Card PNG** export ready for Slack, Linear, GitHub PRs, and postmortems.
5. **Live AI Gateway Telemetry Drawer (`GET /api/gateway-status`):**
   - Surfaces detected Netlify AI Gateway env-var bindings (strictly redacted — never leaks tokens), zero-key status, credit-guard caps, and per-provider latency telemetry.

---

## Architecture

```
netlify-councilgrid/
├── netlify.toml                         # Build, functions (esbuild), CSP & security headers
├── netlify/functions/
│   ├── council.mjs                      # POST /api/council — parallel 3-model AI Gateway router
│   └── gateway-status.mjs               # GET  /api/gateway-status — redacted runtime telemetry
├── server/lib/
│   ├── gateway.mjs                      # Pure-fetch OpenAI, Gemini & Anthropic adapters
│   ├── consensus.mjs                    # Consensus meter, Blind-Spot clustering & ADR/Slack/Jira exports
│   ├── rate-limit.mjs                   # Per-IP sliding-window rate limiter & input sanitizer
│   ├── templates.mjs                    # 4 engineering templates + transparent Local Preview replay
│   └── http.mjs                         # Security & telemetry headers
├── src/
│   ├── index.html                       # Semantic Swiss Precision Desk UI
│   ├── styles.css                       # Swiss Architectural design tokens (#F4F5F7 / #FFFFFF / #111827)
│   ├── app.js                           # Interactive desk controller + localStorage session log
│   ├── card-export.js                   # Pure Canvas 2D 1200x630 Executive Decision Card renderer
│   └── favicon.svg                      # Geometric 3-node Swiss brand mark
├── scripts/
│   ├── build.mjs                        # Zero-dep deterministic static build -> dist/
│   ├── dev_server.mjs                   # Local HTTP server mounting dist/ + exact Netlify Functions
│   └── qa_visual.mjs                    # Headless Chrome visual & behavioral QA (1440x900 + 390x844)
└── tests/run_tests.mjs                  # 21 automated unit + integration tests (100% pass)
```

### Netlify AI Gateway Routing Matrix

| Provider | Default Model | Auto-Injected Env Vars | REST Path |
|---|---|---|---|
| **OpenAI** | `gpt-5.4-nano` | `OPENAI_BASE_URL` + `OPENAI_API_KEY` | `/v1/chat/completions` (`Authorization: Bearer`) |
| **Google Gemini** | `gemini-3.5-flash-lite` | `GOOGLE_GEMINI_BASE_URL` + `GEMINI_API_KEY` | `/v1beta/models/{model}:generateContent` (`x-goog-api-key`) |
| **Anthropic** | `claude-haiku-5-5` | `ANTHROPIC_BASE_URL` + `ANTHROPIC_API_KEY` | `/v1/messages` (`x-api-key`, `anthropic-version: 2023-06-01`) |
| **Explicit Gateway** | Fallback / Telemetry | `NETLIFY_AI_GATEWAY_URL` + `NETLIFY_AI_GATEWAY_KEY` | Detected & surfaced in Telemetry Drawer |

> **Transparent Local Preview:** When running locally without Netlify AI Gateway env vars, CouncilGrid activates an unmistakable **`LOCAL PREVIEW · OFFLINE REPLAY`** badge. The instant it runs on Netlify after your first production deploy, it automatically switches to **`NETLIFY AI GATEWAY · LIVE 3-MODEL CONSENSUS`** with real multi-provider inference and latency headers.

---

## Quick Start (Local Development)

Requires **Node.js >= 22** (zero `npm install` dependencies required!).

```bash
# 1. Build static assets -> dist/
npm run build

# 2. Run all 21 automated unit & integration tests
npm test

# 3. Start local dev server (serves dist/ + exact Netlify Functions)
npm run dev
# -> http://127.0.0.1:8888
```

### Deploy to Netlify (Activates Zero-Key AI Gateway)

Do **NOT** configure personal provider API keys in Netlify site env vars — leave them unset so Netlify AI Gateway injects managed credentials automatically:

```bash
netlify init
netlify deploy --prod
```

Verify live zero-key routing immediately after deploy:
```bash
curl -s https://<your-site>.netlify.app/api/gateway-status
```

---

## Testing & Visual QA

- **Automated Test Suite (`npm test`):** `21/21 PASS` covering OpenAI/Gemini/Anthropic URL normalization, mocked live Netlify AI Gateway protocol headers, OpenAI `max_completion_tokens` compatibility fallback, graceful 2/3 partial-outage quorum, honest 502 total-outage handling, consensus & Sole-Catch blind-spot clustering, per-IP sliding-window rate limiting, input sanitization, ADR/Slack/Jira export generation, and full end-to-end HTTP routing.
- **Live Headless Chrome QA (`npm run qa`):** Verified on both Desktop (`1440×900`) and Mobile (`390×844`) with **0 console errors, 0 page errors, 0 failed network requests, 0px horizontal overflow**, and verified `1200×630` Canvas 2D PNG export.

---

## License

[MIT](./LICENSE) © 2026 [ngominhtam1998](https://github.com/ngominhtam1998)
