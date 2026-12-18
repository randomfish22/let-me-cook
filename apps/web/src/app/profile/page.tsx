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
import { Card, Load, ScoreChip, Visibility, useTask } from "../../components/shared";
import { api, ok } from "../../lib/api";
import { Combo } from "../../components/combo";
import { FOLLOW } from "../../lib/labels";
import { refreshWantToCook } from "../../components/wantToCook";
import { NewList } from "../../components/newList";
import { AvatarEditor } from "../../components/avatar";

const tabs = {
  cooked: "Cooked",
  lists: "Lists",
  training: "Training",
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
    if (t === "progress") setTab("training");
    else if (t && t in tabs) setTab(t as Tab);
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
    <main className="illustrated profile">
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
          refreshLists={lists.refresh}
          mine={mine}
          ratingsReady={!handle || (!!taste.data && !!ease.data)}
        />
      )}
      {tab === "training" && <Training />}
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
  const [avatar, setAvatar] = useState<string | null>();
  return (
    <section className="identity">
      {me && (
        <AvatarEditor
          url={avatar === undefined ? me.avatarUrl : avatar}
          name={me.displayName}
          handle={me.handle}
          onSaved={setAvatar}
        />
      )}
      <div className="identity-main">
        <div className="meta">{me ? "@" + me.handle : "Your kitchen"}</div>
        <h1>{me?.displayName ?? (loading ? "…" : "My profile")}</h1>
        {me?.bio && <p>{me.bio}</p>}
        {me && (
          <div className="follows">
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
      {m.taste && <ScoreChip label="Taste" score={m.taste.score} suffix={` · #${m.taste.rank + 1}`} />}
      {m.ease && <ScoreChip label="Ease" score={m.ease.score} suffix={` · #${m.ease.rank + 1}`} />}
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
          <Card key={r.id} r={r} want={false} showMine={!mine.has(r.id)}>
            <MyRating m={mine.get(r.id)} />
          </Card>
        ))}
      </div>
    </>
  );
}

/**
 * Your lists: Want to cook first, then the lists you made. Cooked lives in
 * its own tab, because rating is the only way to mark something cooked.
 */
function Lists({
  lists,
  refreshLists,
  mine,
  ratingsReady,
}: {
  lists: z.infer<typeof ListSummary>[];
  refreshLists: () => void;
  /** Your own taste and ease ratings, so rated recipes show them. */
  mine: Map<string, Mine>;
  /** False until your ratings load, so we don't flash Rate it on rated recipes. */
  ratingsReady: boolean;
}) {
  const shown = lists.filter((l) => l.kind !== "cooked");
  const wantList = shown.find((l) => l.kind === "want_to_cook");
  const [selected, select] = useState<string | undefined>();
  useEffect(() => {
    const id = new URLSearchParams(location.search).get("list");
    select(
      shown.some((l) => l.id === id) ? id! : (wantList?.id ?? shown[0]?.id),
    );
  }, []);
  function pick(id: string | undefined) {
    select(id);
    history.replaceState(
      null,
      "",
      "/profile?tab=lists" + (id ? "&list=" + id : ""),
    );
  }
  const list = shown.find((l) => l.id === selected);
  const items = useItems(selected);
  const t = useTask();
  return (
    <>
      <div className="chips" aria-label="Your lists">
        {shown.map((l) => (
          <button
            key={l.id}
            aria-pressed={l.id === selected}
            onClick={() => pick(l.id)}
          >
            {l.kind === "want_to_cook" ? "★ " : ""}
            {l.name} · {l.count}
          </button>
        ))}
      </div>
      {list && (
        <>
          <div className="row">
            <h2>{list.name}</h2>
            {list.kind === "custom" && (
              <button
                className="quiet"
                disabled={t.busy}
                onClick={() =>
                  confirm("Delete the list " + list.name + "?") &&
                  t.run(async () => {
                    await api("/lists/" + list.id, ok, undefined, "DELETE");
                    pick(wantList?.id);
                    refreshLists();
                  })
                }
              >
                Delete list
              </button>
            )}
          </div>
          {list.kind === "want_to_cook" && (
            <p className="hint">
              Tap ☆ Want to cook on any recipe to save it here. Rate it once
              you’ve made it and it moves to Cooked.
            </p>
          )}
          {t.notice}
          {items.loading && <p role="status">Loading…</p>}
          {items.data && !items.data.items.length && (
            <p>
              Nothing here yet.{" "}
              {list.kind === "want_to_cook"
                ? "Find something you’d like to make. "
                : "Open a recipe and choose Add to list. "}
              <a href="/search">Search recipes</a>
            </p>
          )}
          <div className="grid">
            {items.data?.items.map((r) => (
              <Card key={r.id} r={r} want={false} showMine={!mine.has(r.id)}>
                {mine.has(r.id) ? (
                  // Rated means cooked: show your ratings to compare, no
                  // Rate it or Remove.
                  <MyRating m={mine.get(r.id)} />
                ) : (
                  ratingsReady && (
                    <div className="row">
                      <a href={"/recipes/" + r.id + "/rate"}>
                        Cooked it? Rate it
                      </a>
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
                            items.refresh();
                            refreshLists();
                            if (list.kind === "want_to_cook")
                              refreshWantToCook();
                          })
                        }
                      >
                        Remove
                      </button>
                    </div>
                  )
                )}
              </Card>
            ))}
          </div>
        </>
      )}
      <NewList
        onMade={(id) => {
          pick(id);
          refreshLists();
        }}
      />
    </>
  );
}

/** Points, your rank, the ranks ahead, and how to earn more. */
function Training() {
  return (
    <Load path="/me/progress" schema={Progress}>
      {(p) => (
        <>
          <article className="training-now">
            <div className="meta">Your rank</div>
            <h2>{p.tier.name}</h2>
            <progress
              aria-label="Progress to next rank"
              value={p.fraction}
              max="1"
            />
            <p>
              {p.points} {p.points === 1 ? "point" : "points"}
              {p.nextTier
                ? " · " +
                  p.nextTier.pointsNeeded +
                  " more to reach " +
                  p.nextTier.name
                : " · Top rank reached"}
            </p>
          </article>
          {p.ladder.length > 0 && (
            <>
              <h2>Ranks to work toward</h2>
              <ol className="ladder">
                {p.ladder.map((tier) => {
                  const state =
                    tier.id === p.tier.id
                      ? "current"
                      : p.points >= tier.minPoints
                        ? "done"
                        : "ahead";
                  return (
                    <li key={tier.id} className={state}>
                      <span className="ladder-mark" aria-hidden="true">
                        {state === "done"
                          ? "✓"
                          : state === "current"
                            ? "●"
                            : tier.id}
                      </span>
                      <b>{tier.name}</b>
                      <small>
                        {state === "current"
                          ? "You are here"
                          : state === "done"
                            ? "Reached"
                            : tier.minPoints +
                              " points · " +
                              (tier.minPoints - p.points) +
                              " to go"}
                      </small>
                    </li>
                  );
                })}
              </ol>
            </>
          )}
          {p.earn.length > 0 && (
            <>
              <h2>How to earn points</h2>
              <ul className="earn">
                {p.earn.map((e) => (
                  <li key={e.label}>
                    <b>+{e.points}</b> {e.label}
                    {e.note && <small> · {e.note}</small>}
                  </li>
                ))}
              </ul>
            </>
          )}
          <h2>Recent points</h2>
          {!p.recent.length && (
            <p>No points yet. Rate a recipe you’ve cooked to start.</p>
          )}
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
