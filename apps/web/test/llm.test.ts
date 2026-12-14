import { htmlToText } from "@letmecook/importer";
import { beforeAll, describe, expect, it } from "vitest";
import type { ApiContext } from "../src/api/context.js";
import { importHandlers } from "../src/api/imports.js";
import type { Db } from "../src/db/types.js";
import { anthropicComplete, extractRecipeFromText, parseJsonReply, rewriteSteps } from "../src/server/llm.js";
import { makeUser, testDb } from "./helpers.js";

describe("llm helpers", () => {
  it("parses JSON from fenced or chatty replies", () => {
    expect(parseJsonReply('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(parseJsonReply('Sure! Here you go: ["x","y"]')).toEqual(["x", "y"]);
    expect(() => parseJsonReply("no json")).toThrow();
  });

  it("extracts a low-confidence recipe and validates the shape", async () => {
    const good = JSON.stringify({ title: "Toast", ingredients: ["2 slices bread", "1 tbsp butter"], steps: ["Toast the bread.", "Butter it."], servings: 1 });
    const r = await extractRecipeFromText(async () => good, "text", "https://x.example/toast");
    expect(r).toMatchObject({ title: "Toast", method: "llm", lowConfidence: true, hasImages: false, servings: 1 });
    expect(r!.ingredients[0]).toMatchObject({ quantity: 2, name: "bread" });
    const none = await extractRecipeFromText(async () => '{"title":"","ingredients":[],"steps":[]}', "text", "https://x.example/a");
    expect(none).toBeNull();
  });

  it("rewrites steps, and keeps the originals if the reply is unusable", async () => {
    const steps = ["Preheat oven to 350F.", "Bake 20 minutes."];
    expect(await rewriteSteps(async () => '["Heat the oven to 350F.","Bake for 20 minutes."]', steps)).toEqual(["Heat the oven to 350F.", "Bake for 20 minutes."]);
    expect(await rewriteSteps(async () => "garbage", steps)).toEqual(steps);
    expect(await rewriteSteps(async () => '["only one"]', steps)).toEqual(steps);
    expect(await rewriteSteps(async () => { throw new Error("down"); }, steps)).toEqual(steps);
  });

  it("calls the Anthropic Messages API with the key in a header and untrusted text in the user turn", async () => {
    let seen: { url: string; headers: Record<string, string>; body: { model: string; system: string; messages: { content: string }[] } } | null = null;
    const fake = (async (url: string, init: RequestInit) => {
      seen = { url, headers: init.headers as Record<string, string>, body: JSON.parse(init.body as string) };
      return new Response(JSON.stringify({ content: [{ type: "text", text: "hello" }] }), { status: 200 });
    }) as unknown as typeof fetch;
    expect(await anthropicComplete("sk-test", fake)("sys", "page text", 100)).toBe("hello");
    expect(seen!.url).toBe("https://api.anthropic.com/v1/messages");
    expect(seen!.headers["x-api-key"]).toBe("sk-test");
    expect(seen!.body.model).toMatch(/^claude-/);
    expect(seen!.body.messages[0]!.content).toBe("page text");
    const failing = (async () => new Response("no", { status: 500 })) as unknown as typeof fetch;
    await expect(anthropicComplete("k", failing)("s", "u", 1)).rejects.toThrow(/500/);
  });

  it("htmlToText keeps the article and drops scripts and navigation", () => {
    const t = htmlToText(`<html><nav>Menu</nav><script>evil()</script><article><h1>Soup</h1><p>Add <b>water</b>.</p></article></html>`);
    expect(t).toContain("Soup");
    expect(t).toContain("Add water.");
    expect(t).not.toContain("evil");
    expect(t).not.toContain("Menu");
  });
});

describe("import LLM fallback", () => {
  let db: Db;
  beforeAll(async () => {
    db = await testDb();
  }, 60_000);

  const make = (extract?: ApiContext["importer"] extends infer I ? (I extends { extractRecipe?: infer E } ? E : never) : never): ApiContext => ({
    db,
    getUserId: async (r) => r.headers.get("x-user"),
    importer: {
      resolve: async () => ["93.184.216.34"],
      fetchImpl: (async () => new Response("<html><article><h1>Toast</h1><p>2 slices bread. Toast them.</p></article></html>", { headers: { "content-type": "text/html" } })) as unknown as typeof fetch,
      extractRecipe: extract,
    },
  });
  const post = (user: string, url: string) =>
    new Request("http://t/i", { method: "POST", headers: { "x-user": user, "content-type": "application/json" }, body: JSON.stringify({ url }) });

  it("returns a low-confidence draft when structured data is missing", async () => {
    const u = await makeUser(db);
    const ctx = make(async (text, url) => {
      expect(text).toContain("Toast them");
      return extractRecipeFromText(async () => JSON.stringify({ title: "Toast", ingredients: ["2 slices bread", "butter"], steps: ["Toast it.", "Serve it."] }), text, url);
    });
    const res = await (await importHandlers(ctx).create(post(u.id, "https://nostructure.example/toast"))).json();
    expect(res).toMatchObject({ status: "ready", lowConfidence: true });
    expect(res.draft.title).toBe("Toast");
  });

  it("fails gracefully when the LLM errors or finds nothing", async () => {
    const u = await makeUser(db);
    const boom = await (await importHandlers(make(async () => { throw new Error("down"); })).create(post(u.id, "https://nostructure.example/a"))).json();
    expect(boom.status).toBe("failed");
    const none = await (await importHandlers(make(async () => null)).create(post(u.id, "https://nostructure.example/b"))).json();
    expect(none.status).toBe("failed");
  });
});
