# CouncilGrid — Netlify Unwrapped 2026 Week 2 Submission & Day-0 Deploy Kit

> **CRITICAL TIMING LOCK:**
> - **DO NOT deploy before Mon Dec 8, 2026 `08:00 UTC` (Week 2 Open / 12:00 AM PT)!**
> - **Deploy & submit on Day-0 (Mon Dec 8 `08:00 UTC`+)** and freeze production deploys before **Mon Dec 14, 2026 `23:59 PT` (`2026-12-15 07:59 UTC`)** until winners are announced **Fri Dec 18, 2026**!

---

## 1. Exact Day-0 Production Deploy Commands (Mon Dec 8, `>= 08:00 UTC`)

Run from `C:\Users\DELL\.gemini\antigravity\scratch\survival-30d\hackathons\netlify-councilgrid`:

```powershell
# 1. Confirm clean build & 21/21 passing tests
npm run build
npm test

# 2. Create fresh Netlify site (DO NOT set OPENAI_API_KEY / GEMINI_API_KEY / ANTHROPIC_API_KEY!)
netlify sites:create --name councilgrid-unwrapped-2026
netlify link --name councilgrid-unwrapped-2026

# 3. First production deploy — activates zero-key Netlify AI Gateway automatically!
netlify deploy --prod

# 4. Verify live Netlify AI Gateway auto-injection (expect liveReady: true, activeProviderCount: 3)
Invoke-RestMethod "https://councilgrid-unwrapped-2026.netlify.app/api/gateway-status" | ConvertTo-Json -Depth 5

# 5. Live 3-model smoke test (verifies OpenAI + Gemini + Anthropic parallel routing in 1 call!)
$body = @{
  templateId = "release"
  posture = "balanced"
  title = "Release v4.12.0: Stateless Ed25519 OAuth JWTs"
  prompt = "PR #1894 migrates OAuth session tokens to stateless Ed25519 JWTs (15m TTL) with online tenant_region backfill. Tests 412/412 green, 45m soak, replica rollback script untested, revocation waits for 15m TTL."
} | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri "https://councilgrid-unwrapped-2026.netlify.app/api/council" -ContentType "application/json" -Body $body | ConvertTo-Json -Depth 6
```

*(Note: After Step 5 verifies `mode: "live-gateway"` and `quorum.active >= 2`, DO NOT push any further production deploys after Dec 14 23:59 PT!)*

---

## 2. Submission Form Copy (Netlify Unwrapped 2026 — Week 2: `Work tools`)

- **App Name:** `CouncilGrid`
- **Track / Theme:** `Work tools` (Week 2 — Featured Primitive: `Netlify AI Gateway`)
- **Live URL:** `https://councilgrid-unwrapped-2026.netlify.app` *(confirm exact URL from `netlify deploy --prod` output)*
- **GitHub Repo:** `https://github.com/ngominhtam1998/councilgrid-netlify`

### Ultra-Crisp 1-Line Pitch (Under 160 chars)
> Zero-key multi-model engineering decision desk: query OpenAI, Gemini & Anthropic in parallel via Netlify AI Gateway to catch blind spots and export ADRs.

### Short Description (2–3 Sentences, Judge-Ready)
> **CouncilGrid** turns high-stakes engineering decisions—incident triage, RFC trade-offs, release gates, and customer escalations—into instant 3-model consensus audits. Powered by **Netlify AI Gateway**, a single zero-key Netlify Function queries **OpenAI (`gpt-5.4-nano`)**, **Google Gemini (`gemini-3.5-flash-lite`)**, and **Anthropic (`claude-haiku-5-5`)** in parallel, surfaces **Sole-Catch Blind Spots** flagged by only 1 model and missed by the other 2, and exports ready-to-paste ADR/Slack/Jira records plus a `1200×630` Executive Decision Card PNG.

---

## 3. Why Judges (Matt Biilmann & Wade Wegner) Will Score CouncilGrid High

1. **Featured Primitive as Core Differentiator (`Netlify AI Gateway`):**
   - Normally querying 3 competing frontier providers side-by-side requires 3 accounts, 3 billing setups, and 3 API keys. CouncilGrid proves that **Netlify AI Gateway** reduces multi-provider consensus from hours of credential plumbing to a single zero-dependency ESM Netlify Function (`netlify/functions/council.mjs`).
   - Built-in **Gateway Telemetry Drawer** (`GET /api/gateway-status`) lets judges visually inspect live injected env-var bindings, zero-key status, credit-guard caps, and per-provider parallel latency telemetry in one click.
2. **Real Engineering Utility (`Work tools`):**
   - Solves a real daily engineering problem: single-model blind spots during SEV-2 incidents, RFC reviews, and release gates.
   - Outputs real shippable team artifacts: ADR Markdown, Slack incident summary, Jira ticket checklist, and a crisp `1200×630` Canvas 2D PNG Decision Card.
3. **Polish & Reliability:**
   - Distinct *Swiss Architectural Engineering Studio / Dieter Rams Precision Desk* design (zero generic purple AI-slop).
   - Graceful 2/3 quorum resilience if any upstream model times out, plus per-IP sliding-window rate limiting and `420`-token caps to protect free-plan credits throughout judging.

---

## 4. Pre-Submit Verification Checklist (Day-0)
- [ ] Deployed strictly on/after `2026-12-08 08:00 UTC`
- [ ] Zero custom provider keys configured on Netlify (AI Gateway auto-injected!)
- [ ] Live header displays emerald **`NETLIFY AI GATEWAY · LIVE 3-MODEL CONSENSUS`** badge
- [ ] Live `POST /api/council` returns `X-CouncilGrid-Mode: live-gateway` & `3/3` active providers
- [ ] Exported `1200×630` PNG card downloads cleanly on live URL
- [ ] Submitted under **Week 2 — `Work tools`** before `2026-12-15 07:59 UTC`
- [ ] Production deploys frozen after deadline until winners announced **Fri Dec 18, 2026**
