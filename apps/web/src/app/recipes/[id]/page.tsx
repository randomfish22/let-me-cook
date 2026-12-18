"use client";
import {
  DIETARY_LABELS,
  RecipeDetail,
  ListSummary,
  Page,
  photoUrl,
} from "@letmecook/contract";
import { useParams } from "next/navigation";
import { useSession } from "next-auth/react";
import { useState } from "react";
import {
  Load,
  Attribution,
  Scores,
  Cards,
  Report,
  useTask,
  ScoreChip,
} from "../../../components/shared";
import { api, ok } from "../../../lib/api";
import { WantButton } from "../../../components/wantToCook";
import { NewList } from "../../../components/newList";
export default function Recipe() {
  const { id } = useParams<{ id: string }>(),
    path = "/recipes/" + id,
    t = useTask(),
    { data } = useSession();
  const [open, toggle] = useState(false),
    [saved, set] = useState("");
  return (
    <main>
      <Load path={path} schema={RecipeDetail}>
        {(r, refresh) => (
          <>
            <div className="meta">
              {[
                r.cuisine,
                r.mealType,
                ...r.dietary.map((d) => DIETARY_LABELS[d]),
                ...r.tags,
              ]
                .filter(Boolean)
                .join(" · ")}
            </div>
            <div className="title-row">
              <h1>{r.title}</h1>
              <WantButton recipeId={id} big cooked={!!r.myRating} />
            </div>
            {r.photos.length > 0 && (
              <div className="gallery" aria-label="Photos">
                {r.photos.map((p, n) => (
                  <img
                    key={p}
                    src={photoUrl(p)}
                    alt={r.title + " photo " + (n + 1)}
                  />
                ))}
              </div>
            )}
            <Attribution r={r} />
            {r.sourceUrl && (
              <p>
                <a href={r.sourceUrl}>{r.attribution || r.sourceUrl} ↗</a>
              </p>
            )}
            <p>{r.description}</p>
            <Scores r={r} />
            {r.myRating && (
              <p className="mine">
                <span>Your rating</span>
                <ScoreChip label="Taste" score={r.myRating.taste} />
                <ScoreChip label="Ease" score={r.myRating.ease} />
                {r.myRating.cost && <b className="tone tone-none">{r.myRating.cost}</b>}
              </p>
            )}
            <div className="row actions">
              {r.myRating ? (
                <a className="btn" href={path + "/rate?rerank=1"}>
                  Rerank
                </a>
              ) : (
                <a className="btn" href={path + "/rate"}>
                  Rate it
                </a>
              )}
              {data && (
                <button
                  className="quiet"
                  aria-expanded={open}
                  onClick={() => toggle(!open)}
                >
                  + Add to list
                </button>
              )}
              {r.canEdit && (
                <a className="edit-link" href={path + "/edit"}>
                  Edit recipe
                </a>
              )}
            </div>
            {r.myRating && (
              <button
                type="button"
                className="link-button"
                disabled={t.busy}
                onClick={() =>
                  confirm("Remove your rating and its points?") &&
                  t.run(async () => {
                    await api("/ratings/" + id, ok, undefined, "DELETE");
                    refresh();
                  })
                }
              >
                Remove ranking
              </button>
            )}
            {open && (
              <Load path="/lists" schema={Page(ListSummary)}>
                {(page, refreshLists) => {
                  const mine = page.items.filter((l) => l.kind === "custom");
                  const addTo = (listId: string, name: string) =>
                    t.run(async () => {
                      await api("/lists/" + listId + "/items", ok, {
                        recipeId: id,
                      });
                      set(name);
                      toggle(false);
                    });
                  return (
                    <div className="add-to-list">
                      {mine.length ? (
                        <>
                          <p className="hint">Choose one of your lists</p>
                          <div className="chips">
                            {mine.map((l) => (
                              <button
                                key={l.id}
                                disabled={t.busy}
                                onClick={() => addTo(l.id, l.name)}
                              >
                                {l.name}
                              </button>
                            ))}
                          </div>
                        </>
                      ) : (
                        <p className="hint">
                          You don’t have any lists yet. Make one, like Italian
                          or Breakfast, and this recipe goes straight in.
                        </p>
                      )}
                      <NewList
                        title="New list"
                        onMade={(listId) => {
                          refreshLists();
                          addTo(listId, "your new list");
                        }}
                      />
                    </div>
                  );
                }}
              </Load>
            )}
            {saved && <p role="status">Saved to {saved}</p>}
            {t.notice}
            <div className="meta">
              {[
                r.servings != null && r.servings + " servings",
                r.prepMin != null && r.prepMin + " min prep",
                r.cookMin != null && r.cookMin + " min cook",
                r.totalMin != null && r.totalMin + " min total",
              ]
                .filter(Boolean)
                .join(" · ")}
            </div>
            <div className="method">
              <article>
                <h2>Ingredients</h2>
                <ul>
                  {r.ingredients.map((i, n) => (
                    <li key={n}>{i.raw}</li>
                  ))}
                </ul>
              </article>
              <section>
                <h2>Method</h2>
                <ol>
                  {r.steps.map((s, n) => (
                    <li key={n}>
                      {s}
                      {r.stepPhotos[n] && (
                        <img
                          className="step-img"
                          src={photoUrl(r.stepPhotos[n]!)}
                          alt={"Step " + (n + 1)}
                          loading="lazy"
                        />
                      )}
                    </li>
                  ))}
                </ol>
              </section>
            </div>
            <Report targetType="recipe" targetId={id} />
            <h2>Similar recipes</h2>
            <Cards path={"/discover/similar/" + id} />
          </>
        )}
      </Load>
    </main>
  );
}
