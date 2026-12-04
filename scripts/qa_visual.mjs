import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { startLocalServer } from "./dev_server.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const outDir = path.join(rootDir, "docs", "screenshots");
const CHROME_PATH = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, "127.0.0.1", () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
    srv.on("error", reject);
  });
}

async function waitForDevToolsJson(debugPort, timeoutMs = 12000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${debugPort}/json/list`);
      if (res.ok) {
        const list = await res.json();
        const page = list.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
        if (page) return page.webSocketDebuggerUrl;
      }
    } catch {
      // Wait for Chrome to open debugging socket
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for headless Chrome DevTools on port ${debugPort}`);
}

class CdpClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
  }

  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((resolve, reject) => {
      this.ws.addEventListener("open", resolve, { once: true });
      this.ws.addEventListener("error", reject, { once: true });
    });

    this.ws.addEventListener("message", (event) => {
      const msg = JSON.parse(String(event.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result);
      } else if (msg.method) {
        const handlers = this.listeners.get(msg.method) || [];
        for (const h of handlers) h(msg.params);
      }
    });
  }

  on(method, fn) {
    const list = this.listeners.get(method) || [];
    list.push(fn);
    this.listeners.set(method, list);
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async evaluate(expression) {
    const res = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(`Page eval error: ${res.exceptionDetails.text}`);
    }
    return res.result?.value;
  }

  async close() {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.close();
    }
  }
}

async function waitForCondition(cdp, jsExpr, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const ok = await cdp.evaluate(jsExpr);
    if (ok) return true;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Timed out waiting for condition: ${jsExpr}`);
}

async function capturePng(cdp, filePath, { fullPage = false } = {}) {
  const params = { format: "png" };
  if (fullPage) {
    const metrics = await cdp.send("Page.getLayoutMetrics");
    const contentW = Math.ceil(metrics.cssContentSize?.width || 1440);
    const contentH = Math.ceil(metrics.cssContentSize?.height || 900);
    params.captureBeyondViewport = true;
    params.clip = { x: 0, y: 0, width: contentW, height: contentH, scale: 1 };
  }
  const { data } = await cdp.send("Page.captureScreenshot", params);
  fs.writeFileSync(filePath, Buffer.from(data, "base64"));
}

async function main() {
  if (!fs.existsSync(CHROME_PATH)) {
    throw new Error(`Chrome executable not found at ${CHROME_PATH}`);
  }
  fs.mkdirSync(outDir, { recursive: true });

  const localSrv = await startLocalServer({ port: 0, env: {}, rebuild: true });
  const debugPort = await getFreePort();
  const tempProfileDir = fs.mkdtempSync(path.join(os.tmpdir(), "councilgrid-qa-"));

  const chromeProc = spawn(
    CHROME_PATH,
    [
      "--headless=new",
      "--disable-gpu",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-extensions",
      "--disable-background-networking",
      `--remote-debugging-port=${debugPort}`,
      `--user-data-dir=${tempProfileDir}`,
      "about:blank",
    ],
    { stdio: "ignore", windowsHide: true }
  );

  const consoleErrors = [];
  const pageErrors = [];
  const failedRequests = [];
  let cdp = null;

  try {
    const wsUrl = await waitForDevToolsJson(debugPort);
    cdp = new CdpClient(wsUrl);
    await cdp.connect();

    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("Network.enable");
    await cdp.send("Log.enable");

    cdp.on("Runtime.consoleAPICalled", (p) => {
      if (p.type === "error" || p.type === "assert") {
        const text = (p.args || []).map((a) => a.value ?? a.description ?? "").join(" ");
        consoleErrors.push(text);
      }
    });
    cdp.on("Runtime.exceptionThrown", (p) => {
      pageErrors.push(p.exceptionDetails?.exception?.description || p.exceptionDetails?.text || "Unknown exception");
    });
    cdp.on("Log.entryAdded", (p) => {
      if (p.entry?.level === "error") consoleErrors.push(p.entry.text || "Log error");
    });
    cdp.on("Network.loadingFailed", (p) => {
      if (!p.canceled) failedRequests.push(`${p.type || "req"} failed: ${p.errorText}`);
    });
    cdp.on("Network.responseReceived", (p) => {
      if (p.response?.status >= 400) {
        failedRequests.push(`HTTP ${p.response.status} ${p.response.url}`);
      }
    });

    // =========================================================================
    // 1. Desktop 1440x900 Hero / Template Selector View
    // =========================================================================
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 1440,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });

    await cdp.send("Page.navigate", { url: localSrv.url });
    await waitForCondition(
      cdp,
      `Boolean(document.getElementById('gatewayStatusText')?.textContent?.includes('LOCAL PREVIEW')) && document.querySelectorAll('.model-card').length === 3`
    );
    await new Promise((r) => setTimeout(r, 250));

    const desktopHeroMetrics = await cdp.evaluate(`({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      overflowPx: Math.max(0, document.documentElement.scrollWidth - window.innerWidth),
      modelCards: document.querySelectorAll('.model-card').length,
      templates: document.querySelectorAll('.template-card').length
    })`);

    await capturePng(cdp, path.join(outDir, "01-desktop-hero.png"), { fullPage: false });

    // =========================================================================
    // 2. Active 3-Model Split/Contested Council + Blind-Spot Matrix (Release Gate)
    // =========================================================================
    await cdp.evaluate(`(() => {
      document.querySelector('[data-template-id="release"]').click();
      document.getElementById('runCouncilBtn').click();
    })()`);

    await waitForCondition(
      cdp,
      `document.getElementById('runStateBadge')?.textContent?.includes('OFFLINE REPLAY') && document.getElementById('activeDecisionTitle')?.textContent?.includes('v4.12.0')`
    );
    await new Promise((r) => setTimeout(r, 250));

    const desktopActiveMetrics = await cdp.evaluate(`({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      overflowPx: Math.max(0, document.documentElement.scrollWidth - window.innerWidth),
      verdict: document.getElementById('consensusVerdictChip')?.textContent,
      blindSpots: document.querySelectorAll('.blindspot-card').length,
      exportLen: (document.getElementById('exportPreview')?.textContent || '').length,
      historyCount: document.getElementById('historyCount')?.textContent
    })`);

    await capturePng(cdp, path.join(outDir, "02-desktop-consensus-split.png"), { fullPage: true });

    // =========================================================================
    // 3. AI Gateway Telemetry Drawer
    // =========================================================================
    await cdp.evaluate(`document.getElementById('openTelemetryBtn').click()`);
    await waitForCondition(
      cdp,
      `!document.getElementById('telemetryDrawer').hidden && document.querySelectorAll('.telemetry-provider-card').length === 3`
    );
    await new Promise((r) => setTimeout(r, 250));
    await capturePng(cdp, path.join(outDir, "03-desktop-gateway-drawer.png"), { fullPage: false });
    await cdp.evaluate(`document.getElementById('closeTelemetryBtn').click()`);

    // =========================================================================
    // 4. 1200x630 Executive Decision Card PNG Export
    // =========================================================================
    await cdp.evaluate(`document.getElementById('exportCardBtn').click()`);
    await waitForCondition(cdp, `!document.getElementById('cardModalBackdrop').hidden`);
    await new Promise((r) => setTimeout(r, 200));

    const cardExport = await cdp.evaluate(`(() => {
      const c = document.getElementById('decisionCardCanvas');
      return { width: c.width, height: c.height, dataUrl: c.toDataURL('image/png') };
    })()`);

    const pngBase64 = cardExport.dataUrl.replace(/^data:image\/png;base64,/, "");
    fs.writeFileSync(path.join(outDir, "04-executive-card-1200x630.png"), Buffer.from(pngBase64, "base64"));
    await cdp.evaluate(`document.getElementById('closeCardModalBtn').click()`);

    // =========================================================================
    // 5. Mobile 390x844 Responsive Layout + Active Run
    // =========================================================================
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 390,
      height: 844,
      deviceScaleFactor: 2,
      mobile: true,
    });
    await cdp.send("Page.navigate", { url: localSrv.url });
    await waitForCondition(
      cdp,
      `Boolean(document.getElementById('gatewayStatusText')?.textContent?.includes('LOCAL PREVIEW'))`
    );
    await cdp.evaluate(`(() => {
      document.querySelector('[data-template-id="escalation"]').click();
      document.getElementById('runCouncilBtn').click();
    })()`);
    await waitForCondition(
      cdp,
      `document.getElementById('activeDecisionTitle')?.textContent?.includes('Acme Logistics')`
    );
    await new Promise((r) => setTimeout(r, 250));

    const mobileMetrics = await cdp.evaluate(`({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      overflowPx: Math.max(0, document.documentElement.scrollWidth - window.innerWidth),
      verdict: document.getElementById('consensusVerdictChip')?.textContent
    })`);

    await capturePng(cdp, path.join(outDir, "05-mobile-390x844.png"), { fullPage: true });

    const report = {
      passed:
        consoleErrors.length === 0 &&
        pageErrors.length === 0 &&
        failedRequests.length === 0 &&
        desktopHeroMetrics.overflowPx === 0 &&
        desktopActiveMetrics.overflowPx === 0 &&
        mobileMetrics.overflowPx === 0 &&
        cardExport.width === 1200 &&
        cardExport.height === 630,
      consoleErrors,
      pageErrors,
      failedRequests,
      desktopHeroMetrics,
      desktopActiveMetrics,
      cardExport: { width: cardExport.width, height: cardExport.height },
      mobileMetrics,
      screenshots: [
        path.join(outDir, "01-desktop-hero.png"),
        path.join(outDir, "02-desktop-consensus-split.png"),
        path.join(outDir, "03-desktop-gateway-drawer.png"),
        path.join(outDir, "04-executive-card-1200x630.png"),
        path.join(outDir, "05-mobile-390x844.png"),
      ],
    };

    console.log(JSON.stringify(report, null, 2));
    if (!report.passed) {
      process.exitCode = 1;
    }
  } finally {
    if (cdp) await cdp.close().catch(() => {});
    try {
      chromeProc.kill("SIGKILL");
    } catch {
      // ignore
    }
    await localSrv.close();
    await new Promise((r) => setTimeout(r, 300));
    fs.rmSync(tempProfileDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error("[QA FAILED]", err);
  process.exit(1);
});
