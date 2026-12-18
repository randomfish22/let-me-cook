"use client";
import { useState, useEffect } from "react";
import { z } from "zod";
import { DIETARY_LABELS, Dietary, UserProfile } from "@letmecook/contract";
import { Combo } from "../../components/combo";
import { Cards, cuisines, meals } from "../../components/shared";
import { api, Failure } from "../../lib/api";
import { FOLLOW } from "../../lib/labels";

/**
 * The only ways to rank: pick any of these, each sorted most-first or
 * least-first, and results blend them equally.
 */
const goals = [
  {
    key: "wTaste",
    dim: "taste",
    label: "Tasty",
    high: "tastiest",
    low: "least tasty",
  },
  { key: "wEase", dim: "ease", label: "Easy", high: "easiest", low: "hardest" },
  {
    key: "wCost",
    dim: "cost",
    label: "Cheap",
    high: "cheapest",
    low: "priciest",
  },
] as const;
type Dir = "high" | "low";
/** Cuisines the search box suggests, one every four seconds. */
const examples = [
  "Thai",
  "Italian",
  "Mexican",
  "Indian",
  "Japanese",
  "Mediterranean",
  "French",
  "Chinese",
  "American",
];
const prices = ["$", "$$", "$$$", "$$$$", "$$$$$"];
const filterNames: Record<string, string> = {
  cuisine: "Cuisine",
  mealType: "Meal",
  maxPrice: "Up to",
  maxTotalMin: "Under",
  minTaste: "Taste at least",
  minEase: "Ease at least",
  dietary: "Dietary",
};
type Filters = Record<string, string>;

export default function Search() {
  const [mode, setMode] = useState<"recipes" | "cooks">("recipes");
  useEffect(() => {
    if (new URLSearchParams(location.search).get("type") === "cooks")
      setMode("cooks");
  }, []);
  return (
    <main className="illustrated search">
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
    for (const k of [
      "dietary",
      "q",
      "cuisine",
      "mealType",
      "maxPrice",
      "maxTotalMin",
      "minTaste",
      "minEase",
    ])
      if (p.get(k)) init[k] = p.get(k)!;
    for (const g of goals)
      if (p.get(g.key) === "high" || p.get(g.key) === "low")
        init[g.key] = p.get(g.key)!;
    set(init);
    setText(init.q ?? "");
  }, []);
  // Keep the address in step so a search can be shared or revisited.
  useEffect(() => {
    const keep = new URLSearchParams();
    for (const [k, v] of Object.entries(filters)) if (v) keep.set(k, v);
    history.replaceState(null, "", "/search" + (keep.size ? "?" + keep : ""));
  }, [filters]);

  const example = useRotating(examples, 4000);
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

  // Each goal is "", "high" or "low"; a tap cycles off → high → low → off.
  const dirOf = (key: string) => (filters[key] || "") as Dir | "";
  const activeGoals = goals.filter((g) => dirOf(g.key));
  function cycle(key: string) {
    const next = { "": "high", high: "low", low: "" }[dirOf(key)];
    change(key, next);
  }
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters))
    if (value && !goals.some((g) => g.key === key)) params.set(key, value);
  if (activeGoals.length) {
    params.set("sort", "blend");
    for (const g of activeGoals)
      params.set(g.key, (1 / activeGoals.length).toFixed(3));
    const low = activeGoals.filter((g) => dirOf(g.key) === "low");
    if (low.length) params.set("low", low.map((g) => g.dim).join(","));
  }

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
          : k === "dietary"
            ? v
                .split(",")
                .map(
                  (d) => DIETARY_LABELS[d as keyof typeof DIETARY_LABELS] ?? d,
                )
                .join(", ")
            : v;
  const hasSearch = !!filters.q || narrowing.length > 0;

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
          placeholder={
            "A dish, an ingredient, or a cuisine like " + example + "…"
          }
          aria-label="Search recipes"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            if (!e.target.value) change("q", "");
          }}
        />
        <button>Search</button>
      </form>

      <h2 className="label">Rank by</h2>
      <div className="chips">
        {goals.map((g) => {
          const dir = dirOf(g.key);
          return (
            <button
              key={g.key}
              aria-pressed={!!dir}
              title="Tap to cycle: most, least, off"
              onClick={() => cycle(g.key)}
            >
              {g.label}
              {dir === "high" ? " ▲" : dir === "low" ? " ▼" : ""}
            </button>
          );
        })}
      </div>
      <p className="hint">
        {activeGoals.length
          ? "Showing " +
            activeGoals.map((g) => g[dirOf(g.key) as Dir]).join(" + ") +
            " first. Tap again to flip, a third time to turn off."
          : "Tap Tasty, Easy or Cheap to rank by it. Tap again to flip it."}
      </p>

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
          <Combo
            label="Meal type"
            options={meals.map((m) => ({
              value: m,
              label: m[0]!.toUpperCase() + m.slice(1),
            }))}
            value={filters.mealType || ""}
            onChange={(v) => change("mealType", v)}
            placeholder="Any"
          />
          <Combo
            label="Maximum price"
            options={prices.map((p, j) => ({ value: String(j + 1), label: p }))}
            value={filters.maxPrice || ""}
            onChange={(v) => change("maxPrice", v)}
            placeholder="Any"
          />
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
                  change(
                    "min" + k,
                    e.target.value === "0" ? "" : e.target.value,
                  )
                }
              />
            </label>
          ))}
        </div>
        <fieldset className="dietary">
          <legend>Dietary</legend>
          <div className="chips">
            {Dietary.options.map((d) => {
              const on = (filters.dietary || "").split(",").includes(d);
              return (
                <button
                  key={d}
                  aria-pressed={on}
                  onClick={() => {
                    const cur = (filters.dietary || "")
                      .split(",")
                      .filter(Boolean);
                    change(
                      "dietary",
                      (on ? cur.filter((x) => x !== d) : [...cur, d]).join(","),
                    );
                  }}
                >
                  {DIETARY_LABELS[d]}
                </button>
              );
            })}
          </div>
        </fieldset>
        <button
          onClick={() => {
            setText("");
            set({});
          }}
        >
          Clear everything
        </button>
      </details>

      <Cards
        path={"/recipes?" + params}
        infinite
        empty="No matches. Try a different search or remove a filter."
      />
    </>
  );
}

/** Steps through items on a timer, for the rotating search example. */
function useRotating(items: readonly string[], ms: number) {
  const [i, setI] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setI((n) => (n + 1) % items.length), ms);
    return () => clearInterval(timer);
  }, [items.length, ms]);
  return items[i];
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
