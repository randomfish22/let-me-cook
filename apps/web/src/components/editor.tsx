"use client";
import { useState } from "react";
import { RecipeInput } from "@letmecook/contract";
import type { z } from "zod";
import { api, created } from "../lib/api";
import { cuisines, meals, useTask } from "./shared";
function Rows({ name, initial }: { name: string; initial: string[] }) {
  const [rows, set] = useState([
    ...initial,
    ...Array<string>(Math.max(0, 2 - initial.length)).fill(""),
  ]);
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
              set(rows.map((s, j) => (j === i ? e.target.value : s)))
            }
          />
          {rows.length > 2 && (
            <button
              aria-label={"Remove " + name + " " + (i + 1)}
              type="button"
              onClick={() => set(rows.filter((_, j) => i !== j))}
            >
              ×
            </button>
          )}
        </div>
      ))}
      <button type="button" onClick={() => set([...rows, ""])}>
        + Add {name.toLowerCase()}
      </button>
    </section>
  );
}
export function Editor({
  initial,
  id,
  draft,
}: {
  initial?: z.infer<typeof RecipeInput>;
  id?: string;
  draft?: string;
}) {
  const t = useTask();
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
        <label>
          Cuisine
          <input
            name="cuisine"
            list="cuisines"
            readOnly={!!id}
            defaultValue={initial?.cuisine ?? ""}
          />
          {id && <small>Cuisine can’t be changed after publishing.</small>}
        </label>
        <datalist id="cuisines">
          {cuisines.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </datalist>
        <label>
          Meal type
          {/* A fixed list, so the Search meal filter always matches. */}
          <select name="mealType" defaultValue={initial?.mealType ?? ""}>
            <option value="">Choose one</option>
            {[
              ...meals,
              ...(initial?.mealType && !meals.includes(initial.mealType)
                ? [initial.mealType]
                : []),
            ].map((m) => (
              <option key={m} value={m}>
                {m[0]!.toUpperCase() + m.slice(1)}
              </option>
            ))}
          </select>
        </label>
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
      <Rows
        name="Ingredient"
        initial={initial?.ingredients.map((i) => i.raw) ?? []}
      />
      <Rows name="Step" initial={initial?.steps ?? []} />
      {t.notice}
      <button disabled={t.busy}>
        {id ? "Save changes" : draft ? "Confirm import" : "Publish recipe"}
      </button>
    </form>
  );
}
