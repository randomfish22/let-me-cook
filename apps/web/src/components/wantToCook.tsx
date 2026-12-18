"use client";
import { useEffect, useState } from "react";
import { useSession } from "next-auth/react";
import { ListSummary, Page, RecipeSummary } from "@letmecook/contract";
import { api, ok } from "../lib/api";

/**
 * One shared copy of your Want to cook list for the whole page, so every
 * recipe card can show a one-tap Want to cook button without its own request.
 */
type State = { listId: string; ids: Set<string> };
let state: State | null = null;
let loading: Promise<void> | null = null;
const subscribers = new Set<() => void>();
const notify = () => subscribers.forEach((f) => f());

function load() {
  loading ??= (async () => {
    const lists = await api("/lists", Page(ListSummary));
    const want = lists.items.find((l) => l.kind === "want_to_cook");
    if (!want) return;
    const items = await api("/lists/" + want.id, Page(RecipeSummary));
    state = { listId: want.id, ids: new Set(items.items.map((r) => r.id)) };
    notify();
  })().catch(() => {
    loading = null;
  });
  return loading;
}

/** Call after something else changes the Want to cook list. */
export function refreshWantToCook() {
  loading = null;
  return load();
}

export function useWantToCook() {
  const { status } = useSession();
  const [, rerender] = useState(0);
  useEffect(() => {
    const f = () => rerender((n) => n + 1);
    subscribers.add(f);
    if (status === "authenticated") load();
    return () => {
      subscribers.delete(f);
    };
  }, [status]);
  return {
    ready: status === "authenticated" && !!state,
    has: (id: string) => !!state?.ids.has(id),
    async toggle(id: string) {
      if (!state) return;
      const on = state.ids.has(id);
      // Show the change right away, then undo it if the save fails.
      on ? state.ids.delete(id) : state.ids.add(id);
      notify();
      try {
        if (on)
          await api(
            "/lists/" + state.listId + "/items/" + id,
            ok,
            undefined,
            "DELETE",
          );
        else
          await api("/lists/" + state.listId + "/items", ok, { recipeId: id });
      } catch (e) {
        on ? state.ids.add(id) : state.ids.delete(id);
        notify();
        throw e;
      }
    },
  };
}

/** A small pot with steam rising, for recipes you have cooked. */
export function SteamingPot() {
  return (
    <svg
      className="pot-icon"
      viewBox="0 0 24 24"
      width="1.1em"
      height="1.1em"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M8 2.5c-.8 1 .8 2 0 3M12 2c-.8 1 .8 2 0 3M16 2.5c-.8 1 .8 2 0 3" />
      <path d="M3 10h18M2 10h1m18 0h1" />
      <path d="M4 10v7a4 4 0 0 0 4 4h8a4 4 0 0 0 4-4v-7" />
      <path d="M9.5 8h5" />
    </svg>
  );
}

export function WantButton({
  recipeId,
  big = false,
  cooked = false,
}: {
  recipeId: string;
  big?: boolean;
  /** Rated recipes are cooked: show a Cooked badge instead of the button. */
  cooked?: boolean;
}) {
  const want = useWantToCook();
  const [error, setError] = useState(false);
  if (cooked)
    return (
      <span
        className={"want cooked" + (big ? " big" : "")}
        title="You rated this, so it’s on your Cooked list"
      >
        <SteamingPot /> Cooked
      </span>
    );
  if (!want.ready) return null;
  const on = want.has(recipeId);
  return (
    <button
      type="button"
      className={"want" + (big ? " big" : "")}
      aria-pressed={on}
      title={on ? "On your Want to cook list" : "Save to Want to cook"}
      onClick={() => {
        setError(false);
        want.toggle(recipeId).catch(() => setError(true));
      }}
    >
      {on ? "★ Want to cook" : "☆ Want to cook"}
      {error && " · try again"}
    </button>
  );
}
