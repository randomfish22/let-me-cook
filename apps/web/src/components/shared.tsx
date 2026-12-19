"use client";
import { useState, useEffect, useRef, type ReactNode } from "react";
import { api, Failure, created } from "../lib/api";
import { useSession, SessionProvider, signOut } from "next-auth/react";
import { usePathname } from "next/navigation";
import { z } from "zod";
import { Combo } from "./combo";
import { WantButton } from "./wantToCook";
import { FOLLOW } from "../lib/labels";
import { toneClass, toneWords } from "../lib/scoreTone";
import {
  DIETARY_LABELS,
  Page,
  RecipeSummary,
  Privacy,
  photoUrl,
} from "@letmecook/contract";
export function Shell({ children }: { children: ReactNode }) {
  return (
    <SessionProvider>
      <Header />
      {children}
      <footer>
        <a href="/privacy">Privacy</a>
        <a href="/terms">Terms</a>
      </footer>
    </SessionProvider>
  );
}
const sections = [
  { url: "/", name: "Discover", match: ["/"], auth: false },
  {
    url: "/search",
    name: "Search",
    match: ["/search", "/recipes"],
    auth: false,
  },
  {
    url: "/cook",
    name: "Cook",
    match: ["/cook", "/import", "/claim"],
    auth: true,
  },
  {
    url: "/profile",
    name: "Profile",
    match: ["/profile", "/lists", "/me", "/feed", "/settings"],
    auth: true,
  },
];
function isCurrent(path: string, match: string[]) {
  return match.some((m) =>
    m === "/" ? path === "/" : path === m || path.startsWith(m + "/"),
  );
}
export function Header() {
  const { status } = useSession();
  const path = usePathname() ?? "/";
  const signedIn = status === "authenticated";
  // Recipe pages and their editors belong to Search, except the writer.
  const current =
    path === "/recipes/new"
      ? "Cook"
      : sections.find((s) => isCurrent(path, s.match))?.name;
  return (
    <header>
      <nav>
        <a className="brand" href="/">
          Let Me Cook<span>.</span>
        </a>
        <div className="links">
          {sections.map((s) => (
            <a
              key={s.url}
              aria-current={current === s.name ? "page" : undefined}
              href={s.auth && !signedIn ? "/signin?next=" + encodeURIComponent(s.url) : s.url}
            >
              {s.name}
            </a>
          ))}
        </div>
        {signedIn ? (
          <button onClick={() => signOut({ redirectTo: "/" })}>Sign out</button>
        ) : (
          <a className="btn" href="/signin">
            Sign in
          </a>
        )}
      </nav>
    </header>
  );
}
export function useTask() {
  const [error, setError] = useState<Error>(),
    [busy, setBusy] = useState(false);
  const lock = useRef(false);
  async function run(fn: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError(undefined);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e : new Error("Please try again"));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return {
    run,
    busy,
    error,
    notice: error ? (
      <Banner error={error} />
    ) : busy ? (
      <p role="status">Working…</p>
    ) : null,
  };
}
function Banner({ error }: { error: Error }) {
  return (
    <p role="alert">
      {error.message}{" "}
      {error instanceof Failure && error.existingRecipeId && (
        <a href={"/recipes/" + error.existingRecipeId}>View existing recipe</a>
      )}
    </p>
  );
}
export function Load<S extends z.ZodTypeAny>({
  path,
  schema,
  children,
  hideForbidden = false,
}: {
  path: string;
  schema: S;
  children: (data: z.output<S>, refresh: () => void) => ReactNode;
  hideForbidden?: boolean;
}) {
  const [result, set] = useState<{
      path: string;
      value?: z.output<S>;
      error?: Error;
    }>(),
    [rev, bump] = useState(0);
  const refresh = () => bump((v) => v + 1);
  useEffect(() => {
    let active = true;
    // Let Strict Mode clean up its probe before requesting auto-created lists.
    queueMicrotask(() => {
      if (!active) return;
      api(path, schema).then(
        (value) => {
          if (active) set({ path, value });
        },
        (error) => {
          if (active) set({ path, error });
        },
      );
    });
    return () => {
      active = false;
    };
  }, [path, rev]);
  if (!result || result.path !== path) return <p role="status">Loading…</p>;
  if (result.error)
    return hideForbidden &&
      result.error instanceof Failure &&
      ["forbidden", "unauthorized", "private"].includes(result.error.code) ? null : (
      <>
        <Banner error={result.error} />
        <button onClick={refresh}>Retry</button>
      </>
    );
  return children(result.value!, refresh);
}
export function Attribution({ r }: { r: RecipeSummary }) {
  return (
    <small>
      {r.author && <a href={"/u/" + r.author.handle}>{r.author.displayName}</a>}{" "}
      {r.sourceType === "imported_verified" && "✓ Verified author "}{" "}
      {r.sourceSite}
    </small>
  );
}
/** `showMine` off hides the "You 7.2" chips, for cards that show your ratings separately. */
/** A score chip colored by range (green / yellow / red). */
export function ScoreChip({ label, score, suffix }: { label?: string; score: number | null | undefined; suffix?: ReactNode }) {
  return (
    <b className={toneClass(score)} title={`${label ?? "Score"}: ${toneWords(score)}`}>
      {label && label + " "}
      {score != null ? score.toFixed(1) : "—"}
      {suffix}
    </b>
  );
}
export function Scores({ r, showMine = true }: { r: RecipeSummary; showMine?: boolean }) {
  return (
    <div className="scores">
      {r.overall != null && (
        <strong className={toneClass(r.overall)} title={`Overall: ${toneWords(r.overall)}`}>
          Overall {r.overall.toFixed(1)}
        </strong>
      )}
      {(["taste", "ease"] as const).map((k) => (
        <span key={k} className={toneClass(r[k].score)} title={`${r[k].label} · ${toneWords(r[k].score)}`}>
          {k} <b>{r[k].score?.toFixed(1) ?? r[k].label}</b>
          {showMine && r[k].mine != null && <small> · you {r[k].mine!.toFixed(1)}</small>}
        </span>
      ))}
      <span className="cost">
        Cost <b>{r.cost ?? "—"}</b>
      </span>
      <span className="rating-count">
        {r.isNew && <span className="new-tag">New</span>}{" "}
        {r.taste.ratingCount
          ? `${r.taste.ratingCount} ${r.taste.ratingCount === 1 ? "rating" : "ratings"}`
          : "No ratings yet"}
      </span>
    </div>
  );
}
export function Card({
  r,
  children,
  want = true,
  showMine = true,
}: {
  r: RecipeSummary;
  children?: ReactNode;
  /** False when the card's children already show the viewer's ratings. */
  showMine?: boolean;
  /** Show the one-tap Want to cook button (signed in only). */
  want?: boolean;
}) {
  return (
    <article>
      {/* Cover slot is always reserved so every card keeps the same shape,
          and a swipeable photo panel can drop in here later. */}
      <a
        className={"card-cover" + (r.cover ? "" : " empty")}
        href={"/recipes/" + r.id}
        tabIndex={-1}
        aria-hidden="true"
      >
        {r.cover ? <img src={photoUrl(r.cover)} alt="" loading="lazy" /> : <span>🍲</span>}
      </a>
      <div className="meta">
        {[
          r.cuisine,
          r.mealType,
          r.totalMin != null ? r.totalMin + " min" : null,
          ...r.dietary.map((d) => DIETARY_LABELS[d]),
        ]
          .filter(Boolean)
          .join("  ·  ")}
      </div>
      <h3>
        <a href={"/recipes/" + r.id}>{r.title}</a>
      </h3>
      <Scores r={r} showMine={showMine} />
      {want && <WantButton recipeId={r.id} cooked={r.taste.mine != null} />}
      {children}
    </article>
  );
}
export function Cards({
  path,
  empty = "No recipes yet.",
  infinite = false,
  quiet = false,
}: {
  path: string;
  empty?: string;
  infinite?: boolean;
  /** Show a soft note instead of an error banner when loading fails. */
  quiet?: boolean;
}) {
  return <Results key={path} {...{ path, empty, infinite, quiet }} />;
}
function Results({
  path,
  empty,
  infinite,
  quiet,
}: {
  path: string;
  empty: string;
  infinite: boolean;
  quiet: boolean;
}) {
  const [rows, set] = useState<RecipeSummary[]>([]),
    [cursor, next] = useState<string | null>("");
  const t = useTask(),
    more = useRef<HTMLButtonElement>(null);
  const [expanded, expand] = useState(false);
  function fetchPage() {
    if (cursor === null) return;
    t.run(async () => {
      const page = await api(
        path +
          (cursor
            ? (path.includes("?") ? "&" : "?") +
              "cursor=" +
              encodeURIComponent(cursor)
            : ""),
        Page(RecipeSummary),
      );
      set((old) => old.concat(page.items));
      next(page.nextCursor);
    });
  }
  useEffect(() => {
    fetchPage();
  }, []);
  useEffect(() => {
    if (
      !more.current ||
      !cursor ||
      !infinite ||
      t.error ||
      t.busy ||
      !("IntersectionObserver" in window)
    )
      return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting) fetchPage();
    });
    observer.observe(more.current);
    return () => observer.disconnect();
  }, [cursor, t.busy, t.error, infinite]);
  return (
    <>
      <div className="grid">
        {(infinite || expanded ? rows : rows.slice(0, 6)).map((r) => (
          <Card key={r.id} r={r} />
        ))}
      </div>
      {quiet && t.error ? (
        <p className="hint">
          {rows.length
            ? "Couldn’t load more right now."
            : "Couldn’t load these right now."}{" "}
          {t.error instanceof Failure && t.error.code === "db_outdated"
            ? t.error.message
            : null}
        </p>
      ) : (
        t.notice
      )}
      {!infinite && !expanded && rows.length > 6 && (
        <button onClick={() => expand(true)}>
          Show all {rows.length} recipes
        </button>
      )}
      {cursor !== null
        ? !t.busy && (
            <button ref={more} onClick={fetchPage}>
              {t.error ? "Retry" : "More recipes"}
            </button>
          )
        : !rows.length && <p>{empty}</p>}
    </>
  );
}
export const cuisines =
  "Italian Mexican Indian Japanese American Thai French Mediterranean Chinese Sandwich".split(
    " ",
  );
export const meals = "breakfast lunch dinner snack dessert".split(" ");
const privacyLabels = {
  public: "Public",
  followers: "Only " + FOLLOW.followers,
  private: "Only me",
};
export function Visibility({ optional = false }) {
  return (
    <Combo
      label="Privacy"
      name="privacy"
      defaultValue={optional ? "" : "public"}
      placeholder={optional ? "Keep current setting" : "Public"}
      options={Privacy.options.map((p) => ({
        value: p,
        label: privacyLabels[p],
      }))}
    />
  );
}
export function Report({
  targetType,
  targetId,
}: {
  targetType: "recipe" | "user";
  targetId: string;
}) {
  const t = useTask(),
    [done, set] = useState(false);
  return done ? (
    <p>Report sent</p>
  ) : (
    <details>
      <summary>Report {targetType}</summary>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const data = new FormData(e.currentTarget);
          t.run(async () => {
            await api("/reports", created, {
              targetType,
              targetId,
              reason: String(data.get("reason")).toLowerCase(),
              details: data.get("details") || undefined,
            });
            set(true);
          });
        }}
      >
        <Combo
          label="Reason"
          name="reason"
          defaultValue="spam"
          options={["Spam", "Copyright", "Abuse", "Inaccurate", "Other"].map(
            (r) => ({ value: r.toLowerCase(), label: r }),
          )}
        />
        <label>
          Details
          <textarea maxLength={1000} name="details" />
        </label>
        <button disabled={t.busy}>Send report</button>
        {t.notice}
      </form>
    </details>
  );
}
