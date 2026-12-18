"use client";
import { ImportDraft } from "@letmecook/contract";
import { useEffect, useState } from "react";
import type { z } from "zod";
import { useTask } from "../../components/shared";
import { Editor } from "../../components/editor";
import { api } from "../../lib/api";

type Mode = "import" | "write";

/** Cook: you already know what you're making. Bring a link or type it out. */
export default function Cook() {
  const [mode, setMode] = useState<Mode>("import");
  useEffect(() => {
    if (new URLSearchParams(location.search).get("mode") === "write")
      setMode("write");
  }, []);
  function pick(m: Mode) {
    setMode(m);
    history.replaceState(null, "", "/cook?mode=" + m);
  }
  return (
    <main className="editor illustrated cook">
      <div className="meta">Let Me Cook • Cook</div>
      <h1>Got something in mind?</h1>
      <p>
        Bring a recipe you already have. Paste a link and we’ll pull it in, or
        write your own from scratch.
      </p>
      <div className="tabs" role="tablist">
        <button
          role="tab"
          aria-selected={mode === "import"}
          onClick={() => pick("import")}
        >
          Import from a link
        </button>
        <button
          role="tab"
          aria-selected={mode === "write"}
          onClick={() => pick("write")}
        >
          Write your own
        </button>
      </div>
      {mode === "import" ? (
        <Import onWrite={() => pick("write")} />
      ) : (
        <Editor allowPhotos />
      )}
      <p className="hint">
        Own a recipe site? <a href="/claim">Claim your website</a>
      </p>
    </main>
  );
}

function Import({ onWrite }: { onWrite: () => void }) {
  const [result, set] = useState<z.infer<typeof ImportDraft>>(),
    t = useTask();
  return (
    <>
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
          Already here. View the recipe →
        </a>
      )}
      {result?.status === "failed" && (
        <p role="alert">
          {result.error}{" "}
          <button type="button" onClick={onWrite}>
            Type it in instead
          </button>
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
    </>
  );
}
