"use client";
import { useState, useEffect } from "react";
import { Cards, cuisines, meals } from "../../components/shared";
import { RecipeQuery } from "@letmecook/contract";
const labels = [
  "Tasty + Easy",
  "Tasty + Cheap",
  "Easy + Cheap",
  "Weeknight Hero",
  "Dealer’s choice",
];
export default function Browse() {
  const [filters, set] = useState<Record<string, string>>({ sort: "taste" });
  useEffect(() => {
    const q = new URLSearchParams(location.search).get("q");
    if (q) set((f) => ({ ...f, q }));
  }, []);
  const change = (key: string, value: string) =>
    set((old) => ({
      ...old,
      [key]: value,
      ...(key === "sort"
        ? { preset: value === "blend" ? "weeknight_hero" : "" }
        : {}),
    }));
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters))
    if (value) params.set(key, value);
  const trending = filters.sort === "trending" && params.size === 1;
  return (
    <main>
      <div className="row">
        <h1>Browse recipes</h1>
        <a className="btn" href="/recipes/new">
          + Write a recipe
        </a>
      </div>
      <div className="row">
        <input
          type="search"
          placeholder="Search recipes…"
          aria-label="Search"
          value={filters.q || ""}
          onChange={(e) => change("q", e.target.value)}
        />
        <select
          aria-label="Sort"
          value={filters.sort}
          onChange={(e) => change("sort", e.target.value)}
        >
          {RecipeQuery.shape.sort.removeDefault().options.map((s) => (
            <option key={s} value={s}>
              Sort by {s}
            </option>
          ))}
        </select>
      </div>
      <div className="chips">
        {RecipeQuery.shape.preset.unwrap().options.map((p, i) => (
          <button
            key={p}
            aria-pressed={filters.preset === p}
            onClick={() => set({ ...filters, sort: "blend", preset: p })}
          >
            {labels[i]}
          </button>
        ))}
      </div>
      <details>
        <summary>Filters</summary>
        <div className="grid">
          {Object.entries({
            cuisine: cuisines,
            mealType: meals,
            maxPrice: ["$", "$$", "$$$", "$$$$", "$$$$$"],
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
                onChange={(e) => change("min" + k, e.target.value)}
              />
            </label>
          ))}
        </div>
        <button onClick={() => set({ sort: "taste" })}>Reset all</button>
      </details>
      {filters.sort === "trending" && !trending && (
        <p>
          Trending is available without filters. Showing newest matches first.
        </p>
      )}
      <Cards
        path={trending ? "/discover/trending" : "/recipes?" + params}
        infinite
        empty="No matches. Try a different search or fewer filters."
      />
    </main>
  );
}
