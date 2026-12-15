"use client";
import { ImportDraft } from "@letmecook/contract";
import { useState } from "react";
import type { z } from "zod";
import { useTask } from "../../components/shared";
import { Editor } from "../../components/editor";
import { api } from "../../lib/api";
export default function Import() {
  const [result, set] = useState<z.infer<typeof ImportDraft>>(),
    t = useTask();
  return (
    <main className="editor">
      <h1>Import a recipe</h1>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const url = new FormData(e.currentTarget).get("url");
          set(undefined);
          t.run(async () => set(await api("/imports", ImportDraft, { url })));
        }}
      >
        <label>
          Recipe link
          <input type="url" name="url" required placeholder="https://…" />
        </label>
        <button disabled={t.busy}>Preview recipe</button>
        {t.notice}
      </form>
      {result?.status === "duplicate" && (
        <a href={"/recipes/" + result.existingRecipeId}>
          View existing recipe →
        </a>
      )}
      {result?.status === "failed" && (
        <p role="alert">
          {result.error} <a href="/recipes/new">Type it in</a>
        </p>
      )}
      {result?.status === "pending" && (
        <p>Still processing. Try again shortly.</p>
      )}
      {result?.status === "ready" && result.draft && (
        <>
          <h2>Review before saving</h2>
          <a href={result.sourceUrl}>Original recipe at {result.sourceUrl}</a>
          {result.lowConfidence && (
            <p role="alert">
              Some details are uncertain. Check each ingredient and step against
              the source.
            </p>
          )}
          <Editor draft={result.id} initial={result.draft} />
        </>
      )}
      <p>
        Own a recipe site? <a href="/claim">Claim your website</a>
      </p>
    </main>
  );
}
