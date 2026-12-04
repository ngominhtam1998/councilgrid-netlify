import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildStaticSite } from "./build.mjs";
import { createCouncilHandler } from "../netlify/functions/council.mjs";
import { createGatewayStatusHandler } from "../netlify/functions/gateway-status.mjs";
import { SlidingWindowRateLimiter } from "../server/lib/rate-limit.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const distDir = path.join(rootDir, "dist");

const MIME_TYPES = Object.freeze({
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".ico": "image/x-icon",
});

const STATIC_SECURITY_HEADERS = Object.freeze({
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'",
});

async function readBodyBuffer(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function toWebRequest(nodeReq, origin) {
  const url = new URL(nodeReq.url || "/", origin);
  const headers = new Headers();
  for (const [key, val] of Object.entries(nodeReq.headers)) {
    if (Array.isArray(val)) headers.set(key, val.join(", "));
    else if (val !== undefined) headers.set(key, val);
  }
  const hasBody = !["GET", "HEAD", "OPTIONS"].includes(nodeReq.method || "GET");
  const body = hasBody ? await readBodyBuffer(nodeReq) : undefined;
  return new Request(url.toString(), {
    method: nodeReq.method,
    headers,
    body,
  });
}

async function sendWebResponse(nodeRes, webRes) {
  const headersObj = {};
  webRes.headers.forEach((value, key) => {
    headersObj[key] = value;
  });
  nodeRes.writeHead(webRes.status, headersObj);
  if (webRes.status === 204 || !webRes.body) {
    nodeRes.end();
    return;
  }
  const buf = Buffer.from(await webRes.arrayBuffer());
  nodeRes.end(buf);
}

export async function startLocalServer({
  port = Number(process.env.PORT) || 8888,
  host = "127.0.0.1",
  env = process.env,
  fetchImpl = fetch,
  rateLimiter = new SlidingWindowRateLimiter(),
  rebuild = true,
} = {}) {
  if (rebuild || !fs.existsSync(path.join(distDir, "index.html"))) {
    buildStaticSite();
  }

  const handleCouncil = createCouncilHandler({ env, fetchImpl, rateLimiter });
  const handleStatus = createGatewayStatusHandler({ env });

  const server = http.createServer(async (nodeReq, nodeRes) => {
    try {
      const origin = `http://${host}:${server.address()?.port || port}`;
      const urlObj = new URL(nodeReq.url || "/", origin);
      const pathname = urlObj.pathname;

      if (pathname === "/api/gateway-status") {
        const webReq = await toWebRequest(nodeReq, origin);
        const webRes = await handleStatus(webReq, { ip: nodeReq.socket?.remoteAddress || "127.0.0.1" });
        await sendWebResponse(nodeRes, webRes);
        return;
      }

      if (pathname === "/api/council") {
        const webReq = await toWebRequest(nodeReq, origin);
        const webRes = await handleCouncil(webReq, { ip: nodeReq.socket?.remoteAddress || "127.0.0.1" });
        await sendWebResponse(nodeRes, webRes);
        return;
      }

      // Static asset serving from dist/
      const cleanRel = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
      const resolvedPath = path.resolve(distDir, cleanRel);
      if (!resolvedPath.startsWith(distDir) || !fs.existsSync(resolvedPath) || !fs.statSync(resolvedPath).isFile()) {
        nodeRes.writeHead(404, { "Content-Type": "text/plain; charset=utf-8", ...STATIC_SECURITY_HEADERS });
        nodeRes.end("Not Found");
        return;
      }

      const ext = path.extname(resolvedPath).toLowerCase();
      const contentType = MIME_TYPES[ext] || "application/octet-stream";
      const fileData = fs.readFileSync(resolvedPath);
      nodeRes.writeHead(200, {
        "Content-Type": contentType,
        "Cache-Control": "no-cache",
        ...STATIC_SECURITY_HEADERS,
      });
      nodeRes.end(fileData);
    } catch (err) {
      nodeRes.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
      nodeRes.end(JSON.stringify({ error: err?.message || "Internal server error" }));
    }
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, resolve);
  });

  const addr = server.address();
  const actualUrl = `http://${host}:${addr.port}`;

  return {
    server,
    port: addr.port,
    url: actualUrl,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
      }),
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 8888;
  const instance = await startLocalServer({ port });
  console.log(`[CouncilGrid dev] Serving dist/ + Netlify Functions at ${instance.url}`);
  console.log(`  - GET  ${instance.url}/api/gateway-status`);
  console.log(`  - POST ${instance.url}/api/council`);
}
