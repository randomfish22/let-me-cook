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
} from "../../../components/shared";
import { api, ok } from "../../../lib/api";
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
            <h1>{r.title}</h1>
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
            <p>
              {r.taste.ratingCount}{" "}
              {r.taste.ratingCount === 1 ? "rating" : "ratings"}
            </p>
            {r.myRating && (
              <p>
                Your rating · Taste {r.myRating.taste.toFixed(1)} · Ease{" "}
                {r.myRating.ease.toFixed(1)} · {r.myRating.cost}
              </p>
            )}
            <div className="row">
              {r.myRating ? (
                <>
                  {["Taste", "Ease"].map((d) => (
                    <a
                      key={d}
                      className="btn"
                      href={path + "/rate?dimension=" + d.toLowerCase()}
                    >
                      Re-rank {d}
                    </a>
                  ))}
                  <button
                    onClick={() =>
                      confirm("Remove your rating and its points?") &&
                      t.run(async () => {
                        await api("/ratings/" + id, ok, undefined, "DELETE");
                        refresh();
                      })
                    }
                  >
                    Remove my rating
                  </button>
                </>
              ) : (
                <a className="btn" href={path + "/rate"}>
                  Rate it
                </a>
              )}
              <button onClick={() => toggle(!open)}>Add to list</button>
              {data && <a href={path + "/edit"}>Edit recipe</a>}
            </div>
            {open && (
              <Load path="/lists" schema={Page(ListSummary)}>
                {(page) => (
                  <div className="chips">
                    {page.items.map((l) => (
                      <button
                        key={l.id}
                        onClick={() =>
                          t.run(async () => {
                            await api("/lists/" + l.id + "/items", ok, {
                              recipeId: id,
                            });
                            set(l.name);
                            toggle(false);
                          })
                        }
                      >
                        {l.name}
                      </button>
                    ))}
                    <a href="/profile?tab=lists">Manage lists</a>
                  </div>
                )}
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
