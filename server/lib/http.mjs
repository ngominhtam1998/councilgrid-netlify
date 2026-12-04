export const BASE_SECURITY_HEADERS = Object.freeze({
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Cache-Control": "no-store",
});

/**
 * Create a JSON Web Response with consistent security & telemetry headers.
 */
export function jsonResponse(payload, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...BASE_SECURITY_HEADERS,
      ...extraHeaders,
    },
  });
}

/**
 * Extract client IP cleanly across Netlify Functions and local HTTP servers.
 */
export function extractClientIp(req, context) {
  if (context && typeof context.ip === "string" && context.ip.trim()) {
    return context.ip.trim();
  }
  const headers = req?.headers;
  const getHeader = (name) => {
    if (!headers) return "";
    if (typeof headers.get === "function") return headers.get(name) || "";
    return headers[name] || headers[name.toLowerCase()] || "";
  };

  const nfIp = getHeader("x-nf-client-connection-ip");
  if (nfIp) return nfIp.trim();

  const forwarded = getHeader("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }

  const realIp = getHeader("x-real-ip") || getHeader("client-ip");
  if (realIp) return realIp.trim();

  return "127.0.0.1";
}
