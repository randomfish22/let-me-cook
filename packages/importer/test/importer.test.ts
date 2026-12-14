import { describe, expect, it } from "vitest";
import {
  canonicalUrl,
  durationToMinutes,
  exactHash,
  extractJsonLdRecipe,
  fetchPage,
  importFromUrl,
  isNearVerbatim,
  parseIngredient,
  parseSafeUrl,
} from "../src/index.js";

const page = (json: unknown) => `<html><head><script type="application/ld+json">${JSON.stringify(json)}</script></head></html>`;
const recipe = {
  "@context": "https://schema.org",
  "@type": "Recipe",
  name: "Garlic &amp; Herb Pasta",
  description: "<p>Quick dinner</p>",
  recipeYield: ["4 servings", "4"],
  prepTime: "PT10M",
  cookTime: "PT1H5M",
  recipeCuisine: "Italian",
  image: "https://example.com/a.jpg",
  recipeIngredient: ["8 oz pasta", "2 cloves garlic, minced"],
  recipeInstructions: [
    { "@type": "HowToStep", text: "Boil the pasta." },
    { "@type": "HowToSection", itemListElement: [{ "@type": "HowToStep", text: "Toss with garlic." }] },
  ],
};

describe("json-ld extraction", () => {
  it("extracts a recipe, including from @graph, with no images", () => {
    const r = extractJsonLdRecipe(page({ "@graph": [{ "@type": "WebSite" }, recipe] }), "https://www.example.com/pasta")!;
    expect(r.title).toBe("Garlic & Herb Pasta");
    expect(r.servings).toBe(4);
    expect(r.prepMin).toBe(10);
    expect(r.cookMin).toBe(65);
    expect(r.steps).toEqual(["Boil the pasta.", "Toss with garlic."]);
    expect(r.sourceSite).toBe("example.com");
    expect(r.hasImages).toBe(false);
    expect(JSON.stringify(r)).not.toContain("a.jpg");
  });
  it("returns null without usable data", () => {
    expect(extractJsonLdRecipe("<html></html>", "https://example.com")).toBeNull();
    expect(extractJsonLdRecipe(page({ "@type": "Recipe", name: "x" }), "https://example.com")).toBeNull();
    expect(extractJsonLdRecipe(`<script type="application/ld+json">{bad</script>`, "https://example.com")).toBeNull();
  });
  it("parses durations", () => {
    expect(durationToMinutes("PT90M")).toBe(90);
    expect(durationToMinutes("P1DT2H")).toBe(1560);
    expect(durationToMinutes("nope")).toBeNull();
  });
});

describe("ingredient parsing", () => {
  it("splits quantity, unit, name, note", () => {
    expect(parseIngredient("2 cups flour, sifted")).toMatchObject({ quantity: 2, unit: "cup", name: "flour", note: "sifted" });
    expect(parseIngredient("1 1/2 tablespoons olive oil")).toMatchObject({ quantity: 1.5, unit: "tbsp", name: "olive oil" });
    expect(parseIngredient("½ tsp salt")).toMatchObject({ quantity: 0.5, unit: "tsp", name: "salt" });
    expect(parseIngredient("2 large eggs (room temperature)")).toMatchObject({ quantity: 2, unit: null, name: "large eggs", note: "room temperature" });
    expect(parseIngredient("Salt to taste")).toMatchObject({ quantity: null, name: "Salt to taste" });
    expect(parseIngredient("2 cups flour, sifted").raw).toBe("2 cups flour, sifted");
  });
});

describe("ssrf", () => {
  it.each(["file:///etc/passwd", "ftp://x.com", "http://localhost/", "http://127.0.0.1/", "http://10.0.0.5/", "http://169.254.169.254/", "http://[::1]/", "http://u:p@example.com/", "not a url"])(
    "rejects %s",
    (u) => expect(() => parseSafeUrl(u)).toThrow(),
  );
  it("allows public urls", () => expect(parseSafeUrl("https://example.com/x").hostname).toBe("example.com"));
  it("blocks hosts that resolve privately and redirects to private hosts", async () => {
    await expect(fetchPage("https://evil.test/", { resolve: async () => ["10.0.0.1"] })).rejects.toThrow(/private/);
    const f = (async () => new Response(null, { status: 302, headers: { location: "http://127.0.0.1/admin" } })) as unknown as typeof fetch;
    await expect(fetchPage("https://ok.test/", { fetchImpl: f, resolve: async () => ["93.184.216.34"] })).rejects.toThrow();
  });
});

describe("fetch + import", () => {
  const ok = (body: string, type = "text/html") =>
    (async () => new Response(body, { status: 200, headers: { "content-type": type } })) as unknown as typeof fetch;
  const resolve = async () => ["93.184.216.34"];
  it("imports via json-ld", async () => {
    const r = await importFromUrl("https://example.com/pasta", { fetchImpl: ok(page(recipe)), resolve });
    expect(r.ok && r.recipe.title).toBe("Garlic & Herb Pasta");
  });
  it("reports missing structured data so the app can run the fallback", async () => {
    const r = await importFromUrl("https://example.com/x", { fetchImpl: ok("<html>hi</html>"), resolve });
    expect(r).toMatchObject({ ok: false, reason: "no_structured_data" });
  });
  it("enforces size cap and content type", async () => {
    await expect(fetchPage("https://example.com/", { fetchImpl: ok("x".repeat(100)), resolve, maxBytes: 10 })).rejects.toThrow(/large/);
    await expect(fetchPage("https://example.com/", { fetchImpl: ok("{}", "application/json"), resolve })).rejects.toThrow(/HTML/);
  });
});

describe("dedupe", () => {
  it("hashes ignore case, punctuation and ingredient order", () => {
    expect(exactHash(["Salt", "Pepper!"], ["Mix well."])).toBe(exactHash(["pepper", "SALT"], ["mix well"]));
    expect(exactHash(["Salt"], ["Mix"])).not.toBe(exactHash(["Salt"], ["Fry"]));
  });
  it("canonicalizes urls", () => {
    expect(canonicalUrl("https://WWW.Example.com/a/?utm_source=x&id=2#top")).toBe("https://example.com/a?id=2");
  });
  it("flags only near-verbatim steps", () => {
    const a = ["Preheat the oven to 350 degrees and grease a nine inch pan. Whisk the eggs and sugar until pale, then fold in the flour gently."];
    expect(isNearVerbatim(a, a)).toBe(true);
    expect(isNearVerbatim(a, ["Heat a skillet over high heat and sear the steak for three minutes per side before resting."])).toBe(false);
  });
});
