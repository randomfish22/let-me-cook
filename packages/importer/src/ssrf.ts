import { isIP } from "node:net";

/** SSRF protection for server-side fetches (PLAN.md 4.1): http(s) only, public unicast addresses only. */

export class UnsafeUrlError extends Error {}

/** IPv4 ranges that are never a public web server: [a, b, c, d, prefix length]. */
const V4_BLOCKED: [number, number, number, number, number][] = [
  [0, 0, 0, 0, 8], // "this" network
  [10, 0, 0, 0, 8], // private
  [100, 64, 0, 0, 10], // carrier-grade NAT
  [127, 0, 0, 0, 8], // loopback
  [169, 254, 0, 0, 16], // link-local, cloud metadata
  [172, 16, 0, 0, 12], // private
  [192, 0, 0, 0, 24], // IETF protocol assignments
  [192, 0, 2, 0, 24], // documentation
  [192, 88, 99, 0, 24], // 6to4 relay anycast
  [192, 168, 0, 0, 16], // private
  [198, 18, 0, 0, 15], // benchmarking
  [198, 51, 100, 0, 24], // documentation
  [203, 0, 113, 0, 24], // documentation
  [224, 0, 0, 0, 4], // multicast
  [240, 0, 0, 0, 4], // reserved, broadcast
];

const v4ToInt = (ip: string) => ip.split(".").reduce((n, o) => n * 256 + Number(o), 0);

function v4Blocked(n: number): boolean {
  return V4_BLOCKED.some(([a, b, c, d, len]) => {
    const base = a * 2 ** 24 + b * 2 ** 16 + c * 2 ** 8 + d;
    const size = 2 ** (32 - len);
    return Math.floor(n / size) === Math.floor(base / size);
  });
}

/** Expand any valid IPv6 text form (including an embedded dotted quad) to 8 16-bit groups. */
function v6Groups(ip: string): number[] {
  let s = ip.toLowerCase().replace(/%.*$/, "");
  const dotted = s.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (dotted) {
    const n = v4ToInt(dotted[1]!);
    s = s.slice(0, -dotted[1]!.length) + `${Math.floor(n / 65536).toString(16)}:${(n % 65536).toString(16)}`;
  }
  const double = s.indexOf("::");
  const head = double < 0 ? s : s.slice(0, double);
  const tail = double < 0 ? "" : s.slice(double + 2);
  const h = head ? head.split(":") : [];
  const t = tail ? tail.split(":") : [];
  const fill = double < 0 ? [] : new Array(8 - h.length - t.length).fill("0");
  return [...h, ...fill, ...t].map((x) => parseInt(x, 16));
}

function v6Blocked(ip: string): boolean {
  const g = v6Groups(ip);
  const first5Zero = g.slice(0, 5).every((x) => x === 0);
  // ::, ::1 and the deprecated IPv4-compatible ::a.b.c.d form
  if (first5Zero && g[5] === 0) return true;
  // IPv4-mapped ::ffff:a.b.c.d: judge the IPv4 address inside
  if (first5Zero && g[5] === 0xffff) return v4Blocked(g[6]! * 65536 + g[7]!);
  // NAT64 (64:ff9b::/96, 64:ff9b:1::/48) can reach any IPv4 address, private ones included
  if (g[0] === 0x64 && g[1] === 0xff9b) return true;
  // 6to4 2002::/16 embeds an IPv4 address; Teredo 2001::/32 tunnels to one; 2001:db8::/32 is documentation
  if (g[0] === 0x2002) return true;
  if (g[0] === 0x2001 && (g[1] === 0 || g[1] === 0xdb8)) return true;
  // Only global unicast 2000::/3 is public. This rejects ULA fc00::/7, link-local fe80::/10,
  // multicast ff00::/8 and everything unassigned.
  return (g[0]! & 0xe000) !== 0x2000;
}

/** True for any address that isn't a public unicast address (IPv4, or IPv6 in any text form). */
export function isPrivateIp(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) return v4Blocked(v4ToInt(ip));
  if (v === 6) return v6Blocked(ip);
  return true; // not an IP address: refuse rather than guess
}

/** Validates the URL shape. Callers must also check resolved IPs (see `assertPublicHost`, `safeLookup`). */
export function parseSafeUrl(input: string): URL {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new UnsafeUrlError("Not a valid URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new UnsafeUrlError("Only http(s) URLs are allowed");
  if (url.username || url.password) throw new UnsafeUrlError("URLs with credentials are not allowed");
  // Recipe sites live on the standard ports; other ports are how internal services get probed.
  if (url.port && url.port !== "80" && url.port !== "443") throw new UnsafeUrlError("Only standard web ports are allowed");
  const host = url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".internal") || host.endsWith(".local")) {
    throw new UnsafeUrlError("Local hosts are not allowed");
  }
  if (isIP(host)) {
    if (isPrivateIp(host)) throw new UnsafeUrlError("Private addresses are not allowed");
  } else if (!host.includes(".")) {
    throw new UnsafeUrlError("Local hosts are not allowed");
  }
  return url;
}

/** Resolve DNS and reject if any address is private. */
export async function assertPublicHost(
  hostname: string,
  lookup: (h: string) => Promise<string[]>,
): Promise<void> {
  const addrs = isIP(hostname) ? [hostname] : await lookup(hostname);
  if (addrs.length === 0) throw new UnsafeUrlError("Host did not resolve");
  if (addrs.some(isPrivateIp)) throw new UnsafeUrlError("Host resolves to a private address");
}
