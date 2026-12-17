"use client";
import { ListSummary } from "@letmecook/contract";
import { api } from "../lib/api";
import { Visibility, useTask } from "./shared";

/** Make a list such as Italian, Breakfast or Date night. */
export function NewList({
  onMade,
  title = "Make a new list",
}: {
  onMade: (id: string) => void;
  title?: string;
}) {
  const t = useTask();
  return (
    <>
      <h2>{title}</h2>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          const form = e.currentTarget,
            f = new FormData(form);
          t.run(async () => {
            const made = await api("/lists", ListSummary, {
              name: f.get("name"),
              privacy: f.get("privacy") || "public",
            });
            form.reset();
            onMade(made.id);
          });
        }}
      >
        <label>
          List name
          <input
            name="name"
            required
            maxLength={60}
            placeholder="Italian, Breakfast, Date night…"
          />
        </label>
        <Visibility />
        <button disabled={t.busy}>Create list</button>
      </form>
      {t.notice}
    </>
  );
}
