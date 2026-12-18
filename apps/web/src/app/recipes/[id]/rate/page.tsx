"use client";
import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { useSession } from "next-auth/react";
import {
  RatingStep,
  RatingAnswer,
  RankedDimension,
  RecipeDetail,
} from "@letmecook/contract";
import type { z } from "zod";
import { api } from "../../../../lib/api";
import { signinHref } from "../../../../lib/signinReturn";
import { Load, ScoreChip, useTask } from "../../../../components/shared";
export default function Rate() {
  const { id } = useParams<{ id: string }>(),
    { data, status } = useSession();
  useEffect(() => {
    if (status === "unauthenticated") location.replace(signinHref());
  }, [status]);
  return (
    <main className="narrow">
      {data?.user?.id && (
        <Load path={"/recipes/" + id} schema={RecipeDetail}>
          {(r) => <Wizard key={id} recipe={r} user={data.user!.id!} />}
        </Load>
      )}
    </main>
  );
}
function Wizard({
  recipe,
  user,
}: {
  recipe: z.infer<typeof RecipeDetail>;
  user: string;
}) {
  const [step, set] = useState<z.infer<typeof RatingStep>>(),
    t = useTask();
  const query = new URLSearchParams(location.search);
  const dimension = RankedDimension.safeParse(query.get("dimension")).data;
  // ?rerank=1 re-ranks the whole rating: taste, ease and cost again.
  // A recipe you already rated can only be re-ranked, wherever the link came from.
  const rerank =
    !!dimension || query.get("rerank") === "1" || !!recipe.myRating;
  const key = [
    "rating",
    user,
    recipe.id,
    dimension ?? (rerank ? "all" : ""),
  ].join(":");
  function update(s: z.infer<typeof RatingStep>) {
    set(s);
    if (s.prompt.type === "complete") sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, JSON.stringify(s));
  }
  function begin() {
    t.run(async () => {
      update(
        rerank
          ? await api(
              "/ratings/" + recipe.id + "/rerank",
              RatingStep,
              dimension ? { dimension } : {},
            )
          : await api("/ratings/start", RatingStep, { recipeId: recipe.id }),
      );
    });
  }
  useEffect(() => {
    const saved = RatingStep.safeParse(
      JSON.parse(sessionStorage.getItem(key) || "null"),
    );
    if (saved.success) set(saved.data);
    else begin();
  }, [key]);
  function answer(answer: z.infer<typeof RatingAnswer>) {
    t.run(async () =>
      update(
        await api("/ratings/answer", RatingStep, {
          sessionId: step?.sessionId,
          answer,
        }),
      ),
    );
  }
  const p = step?.prompt;
  return (
    <>
      <div className="meta">{recipe.title}</div>
      {step && (
        <progress
          aria-label="Rating progress"
          value={step.progress.done}
          max={step.progress.total || 1}
        />
      )}
      <fieldset disabled={t.busy}>
        {p?.type === "bucket" && (
          <>
            <h1>{p.question}</h1>
            {p.options.map((o) => (
              <button
                key={o.value}
                data-bucket={o.value}
                onClick={() => answer({ type: "bucket", bucket: o.value })}
              >
                {o.label}
              </button>
            ))}
          </>
        )}
        {p?.type === "compare" && (
          <>
            <h1>
              {p.dimension === "taste"
                ? "Which tasted better?"
                : "Which was easier?"}
            </h1>
            <p>{p.hint}</p>
            {(["better", "worse", "tie", "skip"] as const).map((choice, i) => (
              <button
                key={choice}
                onClick={() => answer({ type: "compare", answer: choice })}
              >
                {
                  [
                    p.recipe.title,
                    p.against.title,
                    "Tie · Too tough to call",
                    "Skip",
                  ][i]
                }
              </button>
            ))}
          </>
        )}
        {p?.type === "cost" && (
          <>
            <h1>How much did it cost?</h1>
            <p>{p.hint}</p>
            {p.options.map((o) => (
              <button
                key={o.value}
                onClick={() => answer({ type: "cost", level: o.value })}
              >
                {o.display} · {o.label}
              </button>
            ))}
          </>
        )}
        {p?.type === "complete" && (
          <>
            <h1>Rating saved</h1>
            <p className="mine">
              <ScoreChip label="Taste" score={p.taste} />
              <ScoreChip label="Ease" score={p.ease} />
              <b className="tone tone-none">Cost {p.cost ?? "—"}</b>
            </p>
            <strong>
              {p.pointsEarned} {p.pointsEarned === 1 ? "point" : "points"}{" "}
              earned
            </strong>
          </>
        )}
      </fieldset>
      {t.notice}
      {t.error && <button onClick={begin}>Start over</button>}{" "}
      <a href={"/recipes/" + recipe.id}>
        {p?.type === "complete" ? "Back to recipe" : "Leave and finish later"}
      </a>
      {p?.type === "complete" && (
        <>
          {" · "}
          <a href="/profile?tab=cooked">See it in Cooked</a>
        </>
      )}
    </>
  );
}
