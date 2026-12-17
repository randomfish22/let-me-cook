"use client";
import { useEffect, useMemo, useState } from "react";
import { z } from "zod";
import {
  ListSummary,
  MeProfile,
  Page,
  Progress,
  RankedEntry,
  RecipeSummary,
  UserProfile,
} from "@letmecook/contract";
import { Card, Load, Visibility, useTask } from "../../components/shared";
import { api, ok } from "../../lib/api";
import { Combo } from "../../components/combo";
import { FOLLOW } from "../../lib/labels";

const tabs = {
  cooked: "Cooked",
  lists: "Lists",
  progress: "Progress",
  people: FOLLOW.following,
} as const;
type Tab = keyof typeof tabs;
type Mine = { taste?: Ranked; ease?: Ranked };
type Ranked = { rank: number; score: number };

/** Fetches JSON and keeps the last good value; null data means it failed. */
function useData<S extends z.ZodTypeAny>(path: string | null, schema: S) {
  const [state, set] = useState<{ path: string; data: z.output<S> | null }>();
  const [rev, bump] = useState(0);
  useEffect(() => {
    if (!path) return;
    let live = true;
    api(path, schema).then(
      (data) => live && set({ path, data }),
      () => live && set({ path, data: null }),
    );
    return () => {
      live = false;
    };
  }, [path, rev]);
  const ready = !!path && state?.path === path;
  return {
    data: ready ? state.data : undefined,
    loading: !!path && !ready,
    refresh: () => bump((v) => v + 1),
  };
}

export default function Profile() {
  const [tab, setTab] = useState<Tab>("cooked");
  useEffect(() => {
    const t = new URLSearchParams(location.search).get("tab");
    if (t && t in tabs) setTab(t as Tab);
  }, []);
  function pick(t: Tab) {
    setTab(t);
    history.replaceState(null, "", "/profile?tab=" + t);
  }

  const me = useData("/me", MeProfile);
  const handle = me.data?.handle ?? null;
  const base = handle ? "/users/" + encodeURIComponent(handle) : null;
  const taste = useData(
    base && base + "/rankings?dimension=taste",
    Page(RankedEntry),
  );
  const ease = useData(
    base && base + "/rankings?dimension=ease",
    Page(RankedEntry),
  );
  const mine = useMemo(() => {
    const map = new Map<string, Mine>();
    for (const [dim, page] of [
      ["taste", taste.data],
      ["ease", ease.data],
    ] as const)
      for (const e of page?.items ?? [])
        map.set(e.recipe.id, {
          ...map.get(e.recipe.id),
          [dim]: { rank: e.rank, score: e.score },
        });
    return map;
  }, [taste.data, ease.data]);
  const lists = useData("/lists", Page(ListSummary));

  return (
    <main>
      <Identity me={me.data} loading={me.loading} />
      <div className="tabs" role="tablist">
        {(Object.keys(tabs) as Tab[]).map((t) => (
          <button
            key={t}
            role="tab"
            aria-selected={tab === t}
            onClick={() => pick(t)}
          >
            {tabs[t]}
          </button>
        ))}
      </div>
      {lists.data === null && (
        <p role="alert">
          Couldn’t load your lists.{" "}
          <button onClick={lists.refresh}>Retry</button>
        </p>
      )}
      {lists.loading && <p role="status">Loading…</p>}
      {lists.data && tab === "cooked" && (
        <CookedHistory
          lists={lists.data.items}
          mine={mine}
          knowsRatings={!!handle}
        />
      )}
      {lists.data && tab === "lists" && (
        <Lists
          lists={lists.data.items}
          mine={mine}
          refreshLists={lists.refresh}
        />
      )}
      {tab === "progress" && <ProgressView />}
      {tab === "people" && <People handle={handle} />}
    </main>
  );
}

function Identity({
  me,
  loading,
}: {
  me: z.infer<typeof MeProfile> | null | undefined;
  loading: boolean;
}) {
  const progress = useData("/me/progress", Progress).data;
  return (
    <section className="identity">
      <div>
        <div className="meta">{me ? "@" + me.handle : "Your kitchen"}</div>
        <h1>{me?.displayName ?? (loading ? "…" : "My profile")}</h1>
        {me?.bio && <p>{me.bio}</p>}
        {me && (
          <div className="row">
            <a href={"/u/" + me.handle + "/followers"}>
              <b>{me.followers}</b> {FOLLOW.followers}
            </a>
            <a href={"/u/" + me.handle + "/following"}>
              <b>{me.following}</b> {FOLLOW.following}
            </a>
          </div>
        )}
      </div>
      <div className="identity-side">
        {progress && (
          <>
            <strong>{progress.tier.name}</strong>
            <progress
              aria-label="Tier progress"
              value={progress.fraction}
              max="1"
            />
            <small>
              {progress.points} {progress.points === 1 ? "point" : "points"}
              {progress.nextTier &&
                " · " +
                  progress.nextTier.pointsNeeded +
                  " to " +
                  progress.nextTier.name}
            </small>
          </>
        )}
        <a className="btn" href="/settings">
          Edit profile
        </a>
      </div>
    </section>
  );
}

function MyRating({ m }: { m?: Mine }) {
  if (!m?.taste && !m?.ease) return null;
  return (
    <div className="mine">
      <span>Your ratings</span>
      {m.taste && (
        <b>
          Taste {m.taste.score.toFixed(1)} · #{m.taste.rank + 1}
        </b>
      )}
      {m.ease && (
        <b>
          Ease {m.ease.score.toFixed(1)} · #{m.ease.rank + 1}
        </b>
      )}
    </div>
  );
}

function useItems(listId: string | undefined) {
  return useData(listId ? "/lists/" + listId : null, Page(RecipeSummary));
}

function CookedHistory({
  lists,
  mine,
  knowsRatings,
}: {
  lists: z.infer<typeof ListSummary>[];
  mine: Map<string, Mine>;
  knowsRatings: boolean;
}) {
  const cooked = lists.find((l) => l.kind === "cooked");
  const items = useItems(cooked?.id);
  const [order, setOrder] = useState<"recent" | "taste" | "ease">("recent");
  const rows = [...(items.data?.items ?? [])];
  if (order !== "recent")
    rows.sort(
      (a, b) =>
        (mine.get(b.id)?.[order]?.score ?? -1) -
        (mine.get(a.id)?.[order]?.score ?? -1),
    );
  return (
    <>
      <div className="row">
        <h2>What you’ve cooked</h2>
        <Combo
          label="Order"
          options={[
            { value: "recent", label: "Most recent" },
            { value: "taste", label: "Your tastiest" },
            { value: "ease", label: "Your easiest" },
          ]}
          value={order}
          onChange={(v) => setOrder((v || "recent") as typeof order)}
        />
      </div>
      {!knowsRatings && (
        <p className="hint">Couldn’t load your own scores right now.</p>
      )}
      {items.loading && <p role="status">Loading…</p>}
      {items.data && !rows.length && (
        <p>
          Nothing cooked yet. Rate a recipe after you make it and it lands here.{" "}
          <a href="/search">Find something to cook</a>
        </p>
      )}
      <div className="grid">
        {rows.map((r) => (
          <Card key={r.id} r={r}>
            <MyRating m={mine.get(r.id)} />
          </Card>
        ))}
      </div>
    </>
  );
}

function Lists({
  lists,
  mine,
  refreshLists,
}: {
  lists: z.infer<typeof ListSummary>[];
  mine: Map<string, Mine>;
  refreshLists: () => void;
}) {
  const cookedList = lists.find((l) => l.kind === "cooked");
  const wantList = lists.find((l) => l.kind === "want_to_cook");
  const [selected, select] = useState<string | undefined>();
  useEffect(() => {
    const id = new URLSearchParams(location.search).get("list");
    select(
      lists.some((l) => l.id === id) ? id! : (wantList?.id ?? lists[0]?.id),
    );
  }, []);
  const [show, setShow] = useState<"all" | "cooked" | "not">("all");
  const list = lists.find((l) => l.id === selected);
  const items = useItems(selected);
  const cooked = useItems(cookedList?.id);
  const want = useItems(wantList?.id);
  const cookedIds = new Set(cooked.data?.items.map((r) => r.id));
  const wantIds = new Set(want.data?.items.map((r) => r.id));
  const isCooked = (id: string) => cookedIds.has(id) || mine.has(id);
  const t = useTask();
  const rows = (items.data?.items ?? []).filter((r) =>
    show === "all"
      ? true
      : show === "cooked"
        ? isCooked(r.id)
        : !isCooked(r.id),
  );
  function refreshAll() {
    items.refresh();
    want.refresh();
    refreshLists();
  }
  return (
    <>
      <div className="chips" aria-label="Your lists">
        {lists.map((l) => (
          <button
            key={l.id}
            aria-pressed={l.id === selected}
            onClick={() => {
              select(l.id);
              history.replaceState(null, "", "/profile?tab=lists&list=" + l.id);
            }}
          >
            {l.name} · {l.count}
          </button>
        ))}
      </div>
      {list && (
        <>
          <div className="row">
            <h2>{list.name}</h2>
            <small>
              {list.privacy}
              {list.kind === "cooked" && (
                <>
                  {" "}
                  · also shown on your public profile.{" "}
                  <a href="/settings">Change</a>
                </>
              )}
            </small>
            {list.kind === "custom" && (
              <button
                className="quiet"
                disabled={t.busy}
                onClick={() =>
                  confirm("Delete " + list.name + "?") &&
                  t.run(async () => {
                    await api("/lists/" + list.id, ok, undefined, "DELETE");
                    select(wantList?.id);
                    refreshLists();
                  })
                }
              >
                Delete list
              </button>
            )}
          </div>
          {list.kind !== "cooked" && (
            <div className="chips" aria-label="Show">
              {(
                [
                  ["all", "Everything"],
                  ["cooked", "Cooked before"],
                  ["not", "Not cooked yet"],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  aria-pressed={show === k}
                  onClick={() => setShow(k)}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          {t.notice}
          {items.loading && <p role="status">Loading…</p>}
          {items.data && !rows.length && (
            <p>
              {items.data.items.length
                ? "Nothing here matches that filter."
                : "Nothing saved yet."}{" "}
              <a href="/search">Search recipes</a>
            </p>
          )}
          <div className="grid">
            {rows.map((r) => (
              <Card key={r.id} r={r}>
                {isCooked(r.id) ? (
                  <MyRating m={mine.get(r.id)} />
                ) : (
                  wantList &&
                  list.kind !== "want_to_cook" &&
                  (wantIds.has(r.id) ? (
                    <small>On your Want to cook list</small>
                  ) : (
                    <button
                      disabled={t.busy}
                      onClick={() =>
                        t.run(async () => {
                          await api("/lists/" + wantList.id + "/items", ok, {
                            recipeId: r.id,
                          });
                          refreshAll();
                        })
                      }
                    >
                      Want to cook
                    </button>
                  ))
                )}
                {!isCooked(r.id) && (
                  <a href={"/recipes/" + r.id + "/rate"}>Cooked it? Rate it</a>
                )}
                {list.kind === "cooked" && mine.has(r.id) ? (
                  <small>
                    Rated recipes stay here. Withdraw the rating on the recipe
                    page to remove it.
                  </small>
                ) : (
                  <button
                    disabled={t.busy}
                    onClick={() =>
                      t.run(async () => {
                        await api(
                          "/lists/" + list.id + "/items/" + r.id,
                          ok,
                          undefined,
                          "DELETE",
                        );
                        refreshAll();
                      })
                    }
                  >
                    Remove
                  </button>
                )}
              </Card>
            ))}
          </div>
        </>
      )}
      <h2>Make a new list</h2>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          const form = e.currentTarget,
            f = new FormData(form);
          t.run(async () => {
            const made = await api("/lists", ListSummary, {
              name: f.get("name"),
              privacy: f.get("privacy"),
            });
            form.reset();
            select(made.id);
            refreshLists();
          });
        }}
      >
        <label>
          List name
          <input
            name="name"
            required
            maxLength={60}
            placeholder="Date night, Meal prep…"
          />
        </label>
        <Visibility />
        <button disabled={t.busy}>Create list</button>
      </form>
    </>
  );
}

function ProgressView() {
  return (
    <Load path="/me/progress" schema={Progress}>
      {(p) => (
        <>
          <article>
            <strong>{p.tier.name}</strong>
            <h2>
              {p.points} {p.points === 1 ? "point" : "points"}
            </h2>
            <progress aria-label="Tier progress" value={p.fraction} max="1" />
            {p.nextTier
              ? p.nextTier.pointsNeeded + " points to " + p.nextTier.name
              : "Top tier reached"}
          </article>
          <h2>Recent points</h2>
          {!p.recent.length && <p>No points yet. Rate a recipe to start.</p>}
          {p.recent.map((r, i) => (
            <div className="row" key={i}>
              <b>
                {r.delta > 0 ? "+" : ""}
                {r.delta}
              </b>
              {r.reason.replaceAll("_", " ")}
              <small>{new Date(r.at).toLocaleString()}</small>
            </div>
          ))}
        </>
      )}
    </Load>
  );
}

const people = Page(
  UserProfile.pick({ id: true, handle: true, displayName: true }),
);

function People({ handle }: { handle: string | null }) {
  if (!handle)
    return (
      <p className="hint">
        Couldn’t load your {FOLLOW.following} and {FOLLOW.followers} right now.{" "}
        <a href="/feed">See what your {FOLLOW.following} are cooking</a>
      </p>
    );
  const base = "/users/" + encodeURIComponent(handle);
  return (
    <>
      <div className="row">
        <a href="/feed">What your {FOLLOW.following} are cooking →</a>
        <a href="/search?type=cooks">Find cooks</a>
      </div>
      <div className="split">
        {(
          [
            ["following", FOLLOW.following],
            ["followers", FOLLOW.followers],
          ] as const
        ).map(([kind, label]) => (
          <section key={kind}>
            <h2>{label}</h2>
            <Load path={base + "/" + kind} schema={people}>
              {(p) =>
                p.items.length ? (
                  p.items.map((u) => (
                    <article key={u.id}>
                      <a href={"/u/" + u.handle}>
                        {u.displayName} · @{u.handle}
                      </a>
                    </article>
                  ))
                ) : (
                  <p>Nobody yet.</p>
                )
              }
            </Load>
          </section>
        ))}
      </div>
    </>
  );
}
