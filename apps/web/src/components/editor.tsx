"use client";
import { useState } from "react";
import { DIETARY_LABELS, Dietary, RecipeInput } from "@letmecook/contract";
import type { z } from "zod";
import { api, created } from "../lib/api";
import { cuisines, meals, useTask } from "./shared";
import { Combo } from "./combo";
import { CoverPhotos, StepPhoto } from "./photos";
function Rows({
  name,
  initial,
  photos,
  onPhotos,
}: {
  name: string;
  initial: string[];
  /** One photo id or null per row, when rows take photos. */
  photos?: (string | null)[];
  onPhotos?: (photos: (string | null)[]) => void;
}) {
  const [rows, setRows] = useState([
    ...initial,
    ...Array<string>(Math.max(0, 2 - initial.length)).fill(""),
  ]);
  // Rows and their photos move together.
  const set = (next: string[], keep: (i: number) => number | null) => {
    setRows(next);
    if (photos && onPhotos)
      onPhotos(
        next.map((_, i) => {
          const from = keep(i);
          return from === null ? null : (photos[from] ?? null);
        }),
      );
  };
  return (
    <section>
      <h2>{name}s</h2>
      {rows.map((v, i) => (
        <div className="row" key={i}>
          <textarea
            aria-label={name + " " + (i + 1)}
            required
            minLength={name === "Step" ? 3 : 1}
            name={name}
            rows={name === "Step" ? 3 : 1}
            placeholder={name + " " + (i + 1)}
            value={v}
            onChange={(e) =>
              set(
                rows.map((s, j) => (j === i ? e.target.value : s)),
                (j) => j,
              )
            }
          />
          {onPhotos && (
            <StepPhoto
              step={i + 1}
              value={photos?.[i] ?? null}
              onChange={(id) =>
                onPhotos(
                  rows.map((_, j) => (j === i ? id : (photos?.[j] ?? null))),
                )
              }
            />
          )}
          {rows.length > 2 && (
            <button
              aria-label={"Remove " + name + " " + (i + 1)}
              type="button"
              onClick={() =>
                set(
                  rows.filter((_, j) => i !== j),
                  (j) => (j < i ? j : j + 1),
                )
              }
            >
              ×
            </button>
          )}
        </div>
      ))}
      <button type="button" onClick={() => set([...rows, ""], (j) => j)}>
        + Add {name.toLowerCase()}
      </button>
    </section>
  );
}
export function Editor({
  initial,
  id,
  draft,
  allowPhotos = false,
}: {
  initial?: z.infer<typeof RecipeInput>;
  id?: string;
  draft?: string;
  /** Only recipes you wrote take photos; imports never copy the source's photos. */
  allowPhotos?: boolean;
}) {
  const t = useTask();
  const [photos, setPhotos] = useState<string[]>(initial?.photos ?? []);
  const [stepPhotos, setStepPhotos] = useState<(string | null)[]>(
    initial?.stepPhotos ?? [],
  );
  const [dietary, setDietary] = useState<z.infer<typeof Dietary>[]>(
    initial?.dietary ?? [],
  );
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        const value = (name: string) => String(f.get(name) || "").trim();
        const num = (name: string) =>
          value(name) ? Number(value(name)) : null;
        t.run(async () => {
          const ingredients = f.getAll("Ingredient").map((v) => {
            const raw = String(v).trim();
            if (!raw) throw Error("Enter an ingredient in every row.");
            return (
              initial?.ingredients.find((i) => i.raw === raw) ?? {
                raw,
                name: raw,
                note: null,
                quantity: null,
                unit: null,
              }
            );
          });
          const parsed = RecipeInput.safeParse({
            title: value("title"),
            description: value("description") || null,
            cuisine: value("cuisine") || null,
            mealType: value("mealType") || null,
            servings: num("servings"),
            prepMin: num("prepMin"),
            cookMin: num("cookMin"),
            ingredients,
            steps: f.getAll("Step").map((s) => String(s).trim()),
            // No tags field for now; keep any the recipe already has.
            tags: initial?.tags ?? [],
            dietary,
            ...(allowPhotos
              ? {
                  photos,
                  stepPhotos: f
                    .getAll("Step")
                    .map((_, i) => stepPhotos[i] ?? null),
                }
              : {}),
          });
          if (!parsed.success)
            throw Error(
              parsed.error.issues
                .map((i) => i.path.join(" ") + " — " + i.message)
                .join(", "),
            );
          const path = draft
            ? "/imports/" + draft + "/confirm"
            : id
              ? "/recipes/" + id
              : "/recipes";
          const result = await api(
            path,
            created,
            draft ? { edits: parsed.data } : parsed.data,
            id ? "PATCH" : "POST",
          );
          location.assign("/recipes/" + result.id);
        });
      }}
    >
      <label>
        Title
        <input
          name="title"
          defaultValue={initial?.title}
          required
          minLength={2}
          maxLength={140}
        />
      </label>
      <label>
        Description
        <textarea
          name="description"
          maxLength={2000}
          defaultValue={initial?.description ?? ""}
        />
      </label>
      <div className="grid">
        <Combo
          label="Cuisine"
          name="cuisine"
          options={cuisines}
          allowCustom
          readOnly={!!id}
          defaultValue={initial?.cuisine ?? ""}
          placeholder="Italian, Thai…"
          hint={id ? "Cuisine can’t be changed after publishing." : undefined}
        />
        <Combo
          label="Meal type"
          name="mealType"
          options={[
            ...meals,
            ...(initial?.mealType && !meals.includes(initial.mealType)
              ? [initial.mealType]
              : []),
          ].map((m) => ({ value: m, label: m[0]!.toUpperCase() + m.slice(1) }))}
          defaultValue={initial?.mealType ?? ""}
          placeholder="Dinner, dessert…"
        />
        {(["servings", "prepMin", "cookMin"] as const).map((k, i) => (
          <label key={k}>
            {["Servings", "Prep minutes", "Cook minutes"][i]}
            <input
              name={k}
              type="number"
              min={i ? 0 : 1}
              defaultValue={initial?.[k] ?? ""}
            />
          </label>
        ))}
      </div>
      <fieldset className="dietary">
        <legend>
          Dietary <small>optional, tap any that fit</small>
        </legend>
        <div className="chips">
          {Dietary.options.map((d) => (
            <button
              key={d}
              type="button"
              aria-pressed={dietary.includes(d)}
              onClick={() =>
                setDietary((old) =>
                  old.includes(d) ? old.filter((x) => x !== d) : [...old, d],
                )
              }
            >
              {DIETARY_LABELS[d]}
            </button>
          ))}
        </div>
      </fieldset>
      {allowPhotos && <CoverPhotos value={photos} onChange={setPhotos} />}
      <Rows
        name="Ingredient"
        initial={initial?.ingredients.map((i) => i.raw) ?? []}
      />
      <Rows
        name="Step"
        initial={initial?.steps ?? []}
        photos={allowPhotos ? stepPhotos : undefined}
        onPhotos={allowPhotos ? setStepPhotos : undefined}
      />
      {t.notice}
      <button className="submit" disabled={t.busy}>
        {id ? "Save changes" : draft ? "Confirm import" : "Publish recipe"}
      </button>
    </form>
  );
}
