import { lookup } from "node:dns/promises";
import { safeFetch } from "./safeFetch.js";
import { assertPublicHost, parseSafeUrl, UnsafeUrlError } from "./ssrf.js";

export interface FetchOptions {
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  userAgent?: string;
  /** Injectable for tests. */
  fetchImpl?: typeof fetch;
  resolve?: (host: string) => Promise<string[]>;
}

const defaultResolve = async (host: string) => (await lookup(host, { all: true })).map((a) => a.address);

/**
 * Polite, safe page fetch: timeout, size cap, manual redirects with a re-check of
 * every hop (PLAN.md 4.1 step 1). robots.txt and per-domain rate limits are the caller's job.
 */
export async function fetchPage(input: string, opts: FetchOptions = {}): Promise<{ html: string; finalUrl: string }> {
  const { timeoutMs = 10_000, maxBytes = 2_000_000, maxRedirects = 4 } = opts;
  // The default fetch re-checks every address at connect time (DNS rebinding); tests inject their own.
  const f = opts.fetchImpl ?? safeFetch;
  const resolve = opts.resolve ?? defaultResolve;
  const ua = opts.userAgent ?? "LetMeCookBot/0.1 (+recipe importer)";

  let url = parseSafeUrl(input);
  // One budget for the whole fetch, redirects and body included.
  const signal = AbortSignal.timeout(timeoutMs);
  for (let hop = 0; hop <= maxRedirects; hop++) {
    await assertPublicHost(url.hostname.replace(/^\[|\]$/g, ""), resolve);
    const res = await f(url, {
      redirect: "manual",
      headers: { "user-agent": ua, accept: "text/html,application/xhtml+xml" },
      signal,
    });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      if (!loc) throw new Error("Redirect without a location");
      url = parseSafeUrl(new URL(loc, url).toString());
      continue;
    }
    if (!res.ok) throw new Error(`Fetch failed with status ${res.status}`);
    const type = res.headers.get("content-type") ?? "";
    if (!/text\/html|application\/xhtml/i.test(type)) throw new Error("Not an HTML page");
    return { html: await readCapped(res, maxBytes), finalUrl: url.toString() };
  }
  throw new UnsafeUrlError("Too many redirects");
}

export async function readCapped(res: Response, maxBytes: number): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return (await res.text()).slice(0, maxBytes);
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new Error("Page is too large");
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}
