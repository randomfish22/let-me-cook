import { describe, expect, it } from "vitest";
import { compareConfident, confidentScore, flipStats, trendingScores, type TrendingEvent, type TrendingRecipe } from "../src/index.js";

describe("confidence-adjusted sort", () => {
  const site = 7;
  it("ranks one 10 below a 9.0 from 1,000 cooks", () => {
    const one = confidentScore({ n: 1, mean: 10, sd: null }, site)!;
    const many = confidentScore({ n: 1000, mean: 9, sd: 1 }, site)!;
    expect(many).toBeGreaterThan(one);
    expect(many).toBeGreaterThan(8.8);
  });
  it("still lets a small, strong sample climb with more ratings", () => {
    const five = confidentScore({ n: 5, mean: 9.5, sd: 0.5 }, site)!;
    const twenty = confidentScore({ n: 20, mean: 9.5, sd: 0.5 }, site)!;
    expect(twenty).toBeGreaterThan(five);
    expect(five).toBeGreaterThan(confidentScore({ n: 1, mean: 10 }, site)!);
  });
  it("is null when unrated and stays within 0-10", () => {
    expect(confidentScore({ n: 0, mean: 0 }, site)).toBeNull();
    const b = confidentScore({ n: 3, mean: 0.1, sd: 0.1 }, 0.5)!;
    expect(b).toBeGreaterThanOrEqual(0);
  });
  it("puts unrated last and breaks ties by rating count", () => {
    const rows = [
      { id: "unrated", key: null, n: 0 },
      { id: "few", key: 7.001, n: 3 },
      { id: "many", key: 7.0, n: 50 },
      { id: "best", key: 8, n: 1 },
    ];
    expect(rows.sort(compareConfident).map((r) => r.id)).toEqual(["best", "many", "few", "unrated"]);
  });
  it("flips for low-first goals", () => {
    expect(flipStats({ n: 2, mean: 3, sd: 1 })).toEqual({ n: 2, mean: 7, sd: 1 });
  });
});

describe("trending", () => {
  const DAY = 86400000;
  const now = new Date("2026-12-18T00:00:00Z");
  const ago = (d: number) => new Date(now.getTime() - d * DAY);
  const oldUser = ago(365);
  const recipe = (id: string, createdDaysAgo = 100, average: number | null = 8, ratingCount = 10): TrendingRecipe => ({ id, createdAt: ago(createdDaysAgo), average, ratingCount });
  const ev = (recipeId: string, userId: string, daysAgo: number, kind: TrendingEvent["kind"] = "loved", userCreatedAt = oldUser): TrendingEvent => ({ recipeId, userId, kind, at: ago(daysAgo), userCreatedAt });
  const ids = (events: TrendingEvent[], recipes: TrendingRecipe[]) => trendingScores(events, recipes, now).map((x) => x.id);

  it("ignores activity outside the window and favours recent activity", () => {
    const events = [ev("old", "a", 20), ev("old", "b", 20), ev("recent", "c", 1)];
    const out = trendingScores(events, [recipe("old"), recipe("recent")], now);
    expect(out.map((x) => x.id)).toEqual(["recent"]);
    const fresh = trendingScores([ev("x", "a", 1)], [recipe("x")], now)[0]!.score;
    const stale = trendingScores([ev("x", "a", 10)], [recipe("x")], now)[0]!.score;
    expect(fresh).toBeGreaterThan(stale * 4);
  });

  it("a riser beats a steady favourite with the same recent activity", () => {
    const events: TrendingEvent[] = [];
    // Steady: one save a day for the past 6 weeks. Riser: same last-week activity, nothing before.
    for (let d = 0; d < 42; d++) events.push(ev("steady", `s${d}`, d + 0.5, "save"));
    for (let d = 0; d < 14; d++) events.push(ev("riser", `r${d}`, d + 0.5, "save"));
    expect(ids(events, [recipe("steady"), recipe("riser")])).toEqual(["riser", "steady"]);
  });

  it("down-weights brand-new accounts and bursts from one account", () => {
    const newAcct = ago(1);
    const sockpuppets = [1, 2, 3, 4].map((i) => ev("spam", `new${i}`, 0.5, "loved", newAcct));
    const real = [1, 2].map((i) => ev("real", `old${i}`, 0.5));
    expect(ids([...sockpuppets, ...real], [recipe("spam"), recipe("real")])[0]).toBe("real");

    // One cook rating 60 recipes counts less per recipe than a normal cook.
    const burst = Array.from({ length: 60 }, (_, i) => ev(`b${i}`, "bot", 0.5));
    const recipes = [...Array.from({ length: 60 }, (_, i) => recipe(`b${i}`)), recipe("normal")];
    expect(ids([...burst, ev("normal", "person", 0.5)], recipes)[0]).toBe("normal");
  });

  it("counts one rating per cook per recipe", () => {
    const once = trendingScores([ev("x", "a", 1)], [recipe("x")], now)[0]!.score;
    const twice = trendingScores([ev("x", "a", 1), ev("x", "a", 1.1, "fine")], [recipe("x")], now)[0]!.score;
    expect(twice).toBeCloseTo(once);
  });

  it("leaves out low-rated recipes", () => {
    const events = [ev("bad", "a", 0.5), ev("bad", "b", 0.5), ev("ok", "c", 0.5)];
    expect(ids(events, [recipe("bad", 100, 3.2, 8), recipe("ok")])).toEqual(["ok"]);
    // Too few ratings to judge: still eligible.
    expect(ids(events, [recipe("bad", 100, 3.2, 2), recipe("ok")])).toContain("bad");
  });

  it("gives new recipes a chance before anyone rates them, but a loved recipe wins", () => {
    const out = ids([ev("loved", "a", 1)], [recipe("loved"), recipe("brand-new", 0, null, 0), recipe("idle")]);
    expect(out).toEqual(["loved", "brand-new"]);
  });
});
