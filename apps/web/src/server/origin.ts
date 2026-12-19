/**
 * CSRF defence in depth for cookie-authenticated API writes. Auth.js cookies are SameSite=Lax,
 * which already stops most cross-site POSTs; this also refuses any write a browser says came
 * from another site, whatever cookie settings or browser quirks apply.
 */
export function isCrossSiteWrite(method: string, url: string, headers: Headers, appUrl?: string): boolean {
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") return false;
  if (headers.get("sec-fetch-site") === "cross-site") return true;
  const origin = headers.get("origin");
  if (!origin) return false; // not a browser cross-origin request (curl, cron, server-to-server)
  const allowed = new Set([new URL(url).origin]);
  if (appUrl) {
    try {
      allowed.add(new URL(appUrl).origin);
    } catch {
      /* a malformed APP_URL just isn't added */
    }
  }
  return !allowed.has(origin);
}
