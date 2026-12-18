import { afterEach, describe, expect, it, vi } from "vitest";
import { api, created, ok } from "../src/lib/api";
import { RatingStep } from "@letmecook/contract";

afterEach(() => {
  vi.unstubAllGlobals();
});

it("keeps the duplicate recipe link and server message", async () => {
  vi.stubGlobal("fetch", async () =>
    Response.json(
      {
        error: {
          code: "duplicate",
          message: "Already cooked",
          existingRecipeId: "abc",
        },
      },
      { status: 409 },
    ),
  );
  await expect(api("/recipes", created, {})).rejects.toMatchObject({
    code: "duplicate",
    message: "Already cooked",
    existingRecipeId: "abc",
  });
});

it("redirects expired sessions and surfaces the API error", async () => {
  const assign = vi.fn();
  vi.stubGlobal("location", { assign });
  vi.stubGlobal("fetch", async () =>
    Response.json(
      { error: { code: "unauthorized", message: "Please sign in" } },
      { status: 401 },
    ),
  );
  await expect(api("/me", ok, {}, "PATCH")).rejects.toMatchObject({
    code: "unauthorized",
  });
  expect(assign).toHaveBeenCalledWith("/signin");
});

it("sends a single session answer and validates the returned step", async () => {
  const fetch = vi.fn(async () =>
    Response.json({ prompt: { type: "unknown" } }),
  );
  vi.stubGlobal("fetch", fetch);
  const body = { sessionId: "abc", answer: { type: "compare", answer: "tie" } };
  await expect(api("/ratings/answer", RatingStep, body)).rejects.toMatchObject({
    code: "schema",
  });
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch).toHaveBeenCalledWith(
    "/api/v1/ratings/answer",
    expect.objectContaining({ method: "POST", body: JSON.stringify(body) }),
  );
});

import { safeNext } from "../src/lib/signinReturn.js";
describe("sign-in return path", () => {
  it("keeps same-site paths and refuses anything that could leave the site", () => {
    expect(safeNext("/recipes/abc/rate")).toBe("/recipes/abc/rate");
    for (const bad of [null, "", "https://evil.example", "//evil.example", "/\\evil.example", "/signin?next=/x", "javascript:alert(1)"]) expect(safeNext(bad)).toBe("/");
  });
});
