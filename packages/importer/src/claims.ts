import { randomBytes } from "node:crypto";

/** Domain ownership proofs, modelled on Google Search Console (PLAN.md 4.4). */

export type ClaimMethod = "dns" | "meta" | "file";

export const generateToken = () => `lmc-${randomBytes(16).toString("hex")}`;

/** Normalize user input like "https://www.Example.com/path" to "example.com". Throws on junk. */
export function normalizeDomain(input: string): string {
  const raw = input.trim().toLowerCase();
  const host = raw.includes("://") ? new URL(raw).hostname : raw.split("/")[0]!;
  const domain = host.replace(/^www\./, "").replace(/\.$/, "");
  if (!/^(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))+$/.test(domain)) throw new Error("Not a valid domain");
  return domain;
}

export function instructionsFor(method: ClaimMethod, domain: string, token: string): string {
  switch (method) {
    case "dns":
      return `Add a TXT record to ${domain} with the value: letmecook-verify=${token}`;
    case "meta":
      return `Add <meta name="letmecook-verify" content="${token}"> to the <head> of https://${domain}/`;
    case "file":
      return `Serve a plain text file at https://${domain}/.well-known/letmecook-verify.txt containing: ${token}`;
  }
}

export const wellKnownUrl = (domain: string) => `https://${domain}/.well-known/letmecook-verify.txt`;
export const homepageUrl = (domain: string) => `https://${domain}/`;

export function checkDnsRecords(records: string[][], token: string): boolean {
  return records.some((parts) => parts.join("").trim() === `letmecook-verify=${token}`);
}

export function checkMeta(html: string, token: string): boolean {
  // Linear scan: a regex like /<meta[^>]*>/ backtracks badly on a page full of unclosed tags.
  const lower = html.toLowerCase();
  for (let i = lower.indexOf("<meta"); i >= 0; i = lower.indexOf("<meta", i + 5)) {
    const gt = lower.indexOf(">", i);
    if (gt < 0) break;
    const tag = html.slice(i, Math.min(gt + 1, i + 1000));
    const name = tag.match(/\bname\s*=\s*["']([^"']+)["']/i)?.[1];
    const content = tag.match(/\bcontent\s*=\s*["']([^"']+)["']/i)?.[1];
    if (name?.toLowerCase() === "letmecook-verify" && content === token) return true;
  }
  return false;
}

export const checkFile = (text: string, token: string) => text.trim() === token;

/** URLs from a sitemap or sitemap index (<loc> entries). Only same-domain URLs are returned. */
export function parseSitemap(xml: string, domain: string): { urls: string[]; sitemaps: string[] } {
  const urls: string[] = [];
  const sitemaps: string[] = [];
  for (const m of xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)) {
    const loc = m[1]!.replace(/&amp;/g, "&");
    if (!sameSite(loc, domain)) continue;
    (/\.xml(\.gz)?$/i.test(new URL(loc).pathname) ? sitemaps : urls).push(loc);
  }
  return { urls, sitemaps };
}

/** True when the URL's host is the domain or one of its subdomains. */
export function sameSite(url: string, domain: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase().replace(/^www\./, "");
    return host === domain || host.endsWith(`.${domain}`);
  } catch {
    return false;
  }
}
