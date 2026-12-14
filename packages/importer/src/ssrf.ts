import { isIP } from "node:net";

/** SSRF protection for server-side fetches (PLAN.md 4.1): http(s) only, no private addresses. */

export class UnsafeUrlError extends Error {}

function ipv4Private(ip: string): boolean {
  const [a, b] = ip.split(".").map(Number) as [number, number];
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127) ||
    a >= 224
  );
}

export function isPrivateIp(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) return ipv4Private(ip);
  if (v === 6) {
    const l = ip.toLowerCase();
    if (l === "::" || l === "::1") return true;
    const mapped = l.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return ipv4Private(mapped[1]!);
    return l.startsWith("fc") || l.startsWith("fd") || l.startsWith("fe8") || l.startsWith("fe9") || l.startsWith("fea") || l.startsWith("feb");
  }
  return false;
}

/** Validates the URL shape. Callers must also check resolved IPs with `assertPublicHost`. */
export function parseSafeUrl(input: string): URL {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new UnsafeUrlError("Not a valid URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new UnsafeUrlError("Only http(s) URLs are allowed");
  if (url.username || url.password) throw new UnsafeUrlError("URLs with credentials are not allowed");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".internal") || host.endsWith(".local")) {
    throw new UnsafeUrlError("Local hosts are not allowed");
  }
  if (isIP(host) && isPrivateIp(host)) throw new UnsafeUrlError("Private addresses are not allowed");
  return url;
}

/** Resolve DNS and reject if any address is private (guards DNS rebinding to internal hosts). */
export async function assertPublicHost(
  hostname: string,
  lookup: (h: string) => Promise<string[]>,
): Promise<void> {
  const addrs = await lookup(hostname);
  if (addrs.length === 0) throw new UnsafeUrlError("Host did not resolve");
  if (addrs.some(isPrivateIp)) throw new UnsafeUrlError("Host resolves to a private address");
}
