"use client";
import { useState, useEffect } from "react";
import { z } from "zod";
import { UserProfile } from "@letmecook/contract";
import { Cards, cuisines, meals } from "../../components/shared";
import { api, Failure } from "../../lib/api";
import { FOLLOW } from "../../lib/labels";

/** Goals combine: pick any of them and results blend them equally. */
const goals = [
  { key: "wTaste", label: "Tasty" },
  { key: "wEase", label: "Easy" },
  { key: "wCost", label: "Cheap" },
] as const;
const extras = [
  { preset: "weeknight_hero", label: "Weeknight Hero" },
  { preset: "dealers_choice", label: "Dealer’s choice" },
] as const;
const prices = ["$", "$$", "$$$", "$$$$", "$$$$$"];
const sorts = {
  taste: "Tastiest",
  ease: "Easiest",
  cost: "Cheapest",
  newest: "Newest",
  trending: "Trending",
};
const filterNames: Record<string, string> = {
  cuisine: "Cuisine",
  mealType: "Meal",
  maxPrice: "Up to",
  maxTotalMin: "Under",
  minTaste: "Taste at least",
  minEase: "Ease at least",
};
type Filters = Record<string, string>;

export default function Search() {
  const [mode, setMode] = useState<"recipes" | "cooks">("recipes");
  useEffect(() => {
    if (new URLSearchParams(location.search).get("type") === "cooks")
      setMode("cooks");
  }, []);
  return (
    <main>
      <h1>Search</h1>
      <div className="tabs" role="tablist">
        {(["recipes", "cooks"] as const).map((m) => (
          <button
            key={m}
            role="tab"
            aria-selected={mode === m}
            onClick={() => setMode(m)}
          >
            {m === "recipes" ? "Recipes" : "Cooks"}
          </button>
        ))}
      </div>
      {mode === "recipes" ? <RecipeSearch /> : <CookSearch />}
    </main>
  );
}

function RecipeSearch() {
  const [filters, set] = useState<Filters>({});
  const [text, setText] = useState("");
  useEffect(() => {
    const p = new URLSearchParams(location.search);
    const init: Filters = {};
    for (const k of ["q", "cuisine", "mealType", "maxPrice", "maxTotalMin"])
      if (p.get(k)) init[k] = p.get(k)!;
    set(init);
    setText(init.q ?? "");
  }, []);
  // Keep the address in step so a search can be shared or revisited.
  useEffect(() => {
    const keep = new URLSearchParams();
    for (const [k, v] of Object.entries(filters)) if (v) keep.set(k, v);
    history.replaceState(null, "", "/search" + (keep.size ? "?" + keep : ""));
  }, [filters]);

  const change = (key: string, value: string) =>
    set((old) => ({ ...old, [key]: value }));
  const remove = (...keys: string[]) =>
    set((old) => {
      const next = { ...old };
      for (const k of keys) delete next[k];
      return next;
    });

  /** A typed cuisine name becomes a cuisine filter, so text can narrow it. */
  function submit(value: string) {
    const term = value.trim();
    const asCuisine = cuisines.find(
      (c) => c.toLowerCase() === term.toLowerCase(),
    );
    if (asCuisine) {
      setText("");
      set((old) => ({ ...old, q: "", cuisine: asCuisine.toLowerCase() }));
    } else change("q", term);
  }

  const activeGoals = goals.filter((g) => filters[g.key]);
  function toggleGoal(key: string) {
    const on = new Set(activeGoals.map((g) => g.key as string));
    on.has(key) ? on.delete(key) : on.add(key);
    set((old) => {
      const next: Filters = { ...old, preset: "" };
      for (const g of goals)
        next[g.key] = on.has(g.key) ? (1 / on.size).toFixed(3) : "";
      return next;
    });
  }
  function allGoals() {
    set((old) => ({
      ...old,
      preset: "",
      wTaste: "0.333",
      wEase: "0.333",
      wCost: "0.333",
    }));
  }
  function pickExtra(preset: string) {
    set((old) => ({
      ...old,
      preset: old.preset === preset ? "" : preset,
      wTaste: "",
      wEase: "",
      wCost: "",
    }));
  }

  const blended = activeGoals.length > 0 || !!filters.preset;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters))
    if (value && key !== "sort") params.set(key, value);
  params.set("sort", blended ? "blend" : filters.sort || "taste");
  const onlyTrending =
    !blended &&
    filters.sort === "trending" &&
    [...params.keys()].every((k) => k === "sort");

  const narrowing = Object.entries(filters).filter(
    ([k, v]) => v && k in filterNames,
  );
  const describe = (k: string, v: string) =>
    k === "maxPrice"
      ? prices[Number(v) - 1]
      : k === "maxTotalMin"
        ? v + " min"
        : k === "cuisine"
          ? (cuisines.find((c) => c.toLowerCase() === v) ?? v)
          : v;
  const hasSearch = !!filters.q || narrowing.length > 0 || blended;

  return (
    <>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          submit(text);
        }}
      >
        <input
          type="search"
          placeholder="A dish, an ingredient, or a cuisine like Thai…"
          aria-label="Search recipes"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            if (!e.target.value) change("q", "");
          }}
        />
        <button>Search</button>
      </form>

      <h2 className="label">I want it…</h2>
      <div className="chips">
        {goals.map((g) => (
          <button
            key={g.key}
            aria-pressed={!!filters[g.key]}
            onClick={() => toggleGoal(g.key)}
          >
            {g.label}
          </button>
        ))}
        <button
          aria-pressed={activeGoals.length === goals.length}
          onClick={() =>
            activeGoals.length === goals.length
              ? remove("wTaste", "wEase", "wCost")
              : allGoals()
          }
        >
          All of the above
        </button>
        {extras.map((x) => (
          <button
            key={x.preset}
            aria-pressed={filters.preset === x.preset}
            onClick={() => pickExtra(x.preset)}
          >
            {x.label}
          </button>
        ))}
      </div>
      {activeGoals.length > 1 && (
        <p className="hint">
          Ranking by {activeGoals.map((g) => g.label.toLowerCase()).join(" + ")}
          , weighted equally.
        </p>
      )}

      {(filters.q || narrowing.length > 0) && (
        <div className="chips active-filters" aria-label="Active filters">
          {filters.q && (
            <button onClick={() => (setText(""), remove("q"))}>
              “{filters.q}” ✕
            </button>
          )}
          {narrowing.map(([k, v]) => (
            <button key={k} onClick={() => remove(k)}>
              {filterNames[k]} {describe(k, v)} ✕
            </button>
          ))}
        </div>
      )}

      <details className="refine" open={hasSearch || undefined}>
        <summary>{hasSearch ? "Narrow these results" : "Filters"}</summary>
        <div className="grid">
          {Object.entries({
            cuisine: cuisines,
            mealType: meals,
            maxPrice: prices,
          }).map(([key, options], i) => (
            <label key={key}>
              {["Cuisine", "Meal type", "Maximum price"][i]}
              <select
                value={filters[key] || ""}
                onChange={(e) => change(key, e.target.value)}
              >
                <option value="">Any</option>
                {options.map((o, j) => (
                  <option key={o} value={i === 2 ? j + 1 : o.toLowerCase()}>
                    {o}
                  </option>
                ))}
              </select>
            </label>
          ))}
          <label>
            Maximum minutes
            <input
              type="number"
              min="1"
              value={filters.maxTotalMin || ""}
              onChange={(e) => change("maxTotalMin", e.target.value)}
            />
          </label>
          {["Taste", "Ease"].map((k) => (
            <label key={k}>
              Minimum {k} · {Number(filters["min" + k] || 0).toFixed(1)}
              <input
                type="range"
                min="0"
                max="10"
                step=".1"
                value={filters["min" + k] || 0}
                onChange={(e) =>
                  change("min" + k, e.target.value === "0" ? "" : e.target.value)
                }
              />
            </label>
          ))}
          {!blended && (
            <label>
              Sort
              <select
                value={filters.sort || "taste"}
                onChange={(e) => change("sort", e.target.value)}
              >
                {Object.entries(sorts).map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        <button
          onClick={() => {
            setText("");
            set({});
          }}
        >
          Clear everything
        </button>
      </details>

      {filters.sort === "trending" && !blended && !onlyTrending && (
        <p className="hint">
          Trending works without filters. Showing the newest matches first.
        </p>
      )}
      <Cards
        path={onlyTrending ? "/discover/trending" : "/recipes?" + params}
        infinite
        empty="No matches. Try a different search or remove a filter."
      />
    </>
  );
}

const cook = UserProfile.pick({
  handle: true,
  displayName: true,
  bio: true,
  tier: true,
  followers: true,
});

/**
 * Finds a cook by exact handle. Name search needs GET /users?q=
 * (logged in UI_API_REQUESTS.md).
 */
function CookSearch() {
  const [term, setTerm] = useState("");
  const [state, setState] = useState<{
    term: string;
    user?: z.infer<typeof cook> | null;
    error?: string;
  }>();
  const handle = term.trim().replace(/^@/, "").toLowerCase();
  useEffect(() => {
    if (!handle) return setState(undefined);
    let live = true;
    const timer = setTimeout(() => {
      api("/users/" + encodeURIComponent(handle), cook).then(
        (user) => live && setState({ term: handle, user }),
        (e) =>
          live &&
          setState(
            e instanceof Failure && e.code === "not_found"
              ? { term: handle, user: null }
              : { term: handle, error: "Search failed. Try again." },
          ),
      );
    }, 300);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [handle]);
  return (
    <>
      <input
        type="search"
        placeholder="@handle"
        aria-label="Search cooks"
        value={term}
        onChange={(e) => setTerm(e.target.value)}
      />
      <p className="hint">
        Type a cook’s exact handle. Searching by name is coming soon.
      </p>
      {handle && state?.term !== handle && <p role="status">Looking…</p>}
      {state?.term === handle && state.error && (
        <p role="alert">{state.error}</p>
      )}
      {state?.term === handle && state.user === null && (
        <p>No cook with the handle @{handle}.</p>
      )}
      {state?.term === handle && state.user && (
        <article>
          <div className="meta">@{state.user.handle}</div>
          <h3>
            <a href={"/u/" + state.user.handle}>{state.user.displayName}</a>
          </h3>
          {state.user.bio && <p>{state.user.bio}</p>}
          <small>
            {state.user.tier.name} · {state.user.followers}{" "}
            {FOLLOW.theirFollowers}
          </small>
        </article>
      )}
    </>
  );
}
