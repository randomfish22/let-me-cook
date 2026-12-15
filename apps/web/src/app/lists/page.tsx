"use client";
import { ListSummary, Page } from "@letmecook/contract";
import { Visibility, Load, useTask } from "../../components/shared";
import { api, ok } from "../../lib/api";
export default function Lists() {
  const t = useTask();
  return (
    <main>
      <h1>My lists</h1>
      <Load path="/lists" schema={Page(ListSummary)}>
        {(page, refresh) => (
          <>
            <div className="grid">
              {page.items.map((l) => (
                <article key={l.id}>
                  <small>
                    {l.privacy} · {l.count}{" "}
                    {l.count === 1 ? "recipe" : "recipes"}
                  </small>
                  <h3>
                    <a href={"/lists/" + l.id}>{l.name}</a>
                  </h3>
                  {l.kind === "custom" && (
                    <button
                      disabled={t.busy}
                      onClick={() =>
                        confirm("Delete " + l.name + "?") &&
                        t.run(async () => {
                          await api("/lists/" + l.id, ok, undefined, "DELETE");
                          refresh();
                        })
                      }
                    >
                      Delete list
                    </button>
                  )}
                </article>
              ))}
            </div>
            <h2>Create a list</h2>
            <form
              className="row"
              onSubmit={(e) => {
                e.preventDefault();
                const form = e.currentTarget,
                  f = new FormData(form);
                t.run(async () => {
                  await api("/lists", ListSummary, {
                    name: f.get("name"),
                    privacy: f.get("privacy"),
                  });
                  form.reset();
                  refresh();
                });
              }}
            >
              <label>
                List name
                <input name="name" required maxLength={60} />
              </label>
              <Visibility />
              <button disabled={t.busy}>Create list</button>
            </form>
            {t.notice}
          </>
        )}
      </Load>
    </main>
  );
}
