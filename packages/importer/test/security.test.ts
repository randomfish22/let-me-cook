import { describe, expect, it } from "vitest";
import { checkMeta, extractJsonLdRecipe, fetchPage, safeFetch, htmlToText, isPrivateIp, jsonLdBlocks, parseSafeUrl, safeLookup } from "../src/index.js";

/** Regression tests for the 2026-12-19 security review. */

describe("private address filter", () => {
  it.each([
    "http://[::ffff:127.0.0.1]/",
    "http://[::ffff:169.254.169.254]/",
    "http://[::ffff:7f00:1]/",
    "http://[::ffff:10.0.0.1]/",
    "http://[::127.0.0.1]/",
    "http://[::]/",
    "http://[64:ff9b::a9fe:a9fe]/",
    "http://[2002:7f00:1::]/",
    "http://[2001::1]/",
    "http://[fd00::1]/",
    "http://[fe80::1]/",
    "http://[ff02::1]/",
    "http://0x7f.1/",
    "http://2130706433/",
    "http://198.18.0.1/",
    "http://192.0.0.8/",
    "http://100.64.0.1/",
    "http://255.255.255.255/",
    "http://example.com:8080/",
    "http://intranet/",
    "http://metadata.google.internal/",
  ])("rejects %s", (u) => expect(() => parseSafeUrl(u)).toThrow());

  it.each(["https://example.com/", "https://93.184.216.34/", "https://[2606:4700::1111]/", "https://example.com:443/x"])("allows %s", (u) =>
    expect(() => parseSafeUrl(u)).not.toThrow(),
  );

  it("classifies addresses", () => {
    expect(isPrivateIp("::ffff:7f00:1")).toBe(true);
    expect(isPrivateIp("::ffff:5db8:d822")).toBe(false); // 93.184.216.34 mapped
    expect(isPrivateIp("8.8.8.8")).toBe(false);
    expect(isPrivateIp("not-an-ip")).toBe(true);
  });

  it("rejects a redirect to an IPv6-mapped loopback address", async () => {
    const f = (async () => new Response(null, { status: 302, headers: { location: "http://[::ffff:127.0.0.1]/" } })) as unknown as typeof fetch;
    await expect(fetchPage("https://ok.test/", { fetchImpl: f, resolve: async () => ["93.184.216.34"] })).rejects.toThrow(/Private/);
  });

  it("rejects hosts whose DNS answer includes a mapped private address", async () => {
    await expect(fetchPage("https://evil.test/", { resolve: async () => ["93.184.216.34", "::ffff:10.0.0.1"] })).rejects.toThrow(/private/);
  });
});

describe("connect-time lookup (DNS rebinding)", () => {
  const run = (host: string) =>
    new Promise<{ err: NodeJS.ErrnoException | null; addr: unknown }>((ok) => safeLookup(host, { all: true }, (err, addr) => ok({ err, addr })));
  it("refuses a name that resolves to loopback at connect time", async () => {
    const { err } = await run("localhost");
    expect(err?.code).toBe("EPRIVATE");
  });
  it("safeFetch never connects to a name that resolves privately", async () => {
    await expect(safeFetch("http://localhost/")).rejects.toThrow();
    await expect(safeFetch("http://localhost/").catch((e: Error) => (e.cause as NodeJS.ErrnoException)?.code)).resolves.toBe("EPRIVATE");
  });
  it("refuses a private IP literal handed to the socket", async () => {
    const { err } = await run("127.0.0.1");
    expect(err?.code).toBe("EPRIVATE");
  });
});

describe("parsing stays linear on hostile pages", () => {
  const time = (fn: () => void) => {
    const t = Date.now();
    fn();
    return Date.now() - t;
  };
  it("handles 2 MB of unclosed JSON-LD script tags quickly", () => {
    const html = '<script type="application/ld+json">'.repeat(57_000);
    expect(time(() => extractJsonLdRecipe(html, "https://x.test/"))).toBeLessThan(1000);
  });
  it("handles 2 MB of unclosed <main> and comment tags quickly", () => {
    expect(time(() => htmlToText("<main>".repeat(330_000)))).toBeLessThan(1000);
    expect(time(() => htmlToText("<!--".repeat(500_000)))).toBeLessThan(1000);
    expect(time(() => htmlToText("<script>".repeat(250_000)))).toBeLessThan(1000);
    expect(time(() => htmlToText("<a".repeat(1_000_000)))).toBeLessThan(1000);
  });
  it("handles a page of unclosed meta tags quickly", () => {
    expect(time(() => checkMeta("<meta name=x ".repeat(150_000), "tok"))).toBeLessThan(1000);
  });
  it("still finds JSON-LD and readable text", () => {
    expect(jsonLdBlocks('<script>x</script><SCRIPT type="application/ld+json">{"a":1}</SCRIPT>')).toEqual(['{"a":1}']);
    expect(htmlToText("<nav>menu</nav><article><h1>Soup</h1><script>evil()</script><p>Boil &amp; stir</p></article>")).toBe("Soup\nBoil & stir");
  });
});
