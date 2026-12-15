"use client";
import { ListSummary, RecipeSummary, Page } from "@letmecook/contract";
import { useParams } from "next/navigation";
import { Load, Card, useTask } from "../../../components/shared";
import { api, ok } from "../../../lib/api";
export default function List() {
  const { id } = useParams<{ id: string }>(),
    path = "/lists/" + id,
    t = useTask();
  return (
    <main>
      <a href="/lists">← My lists</a>
      <Load path="/lists" schema={Page(ListSummary)}>
        {(page) => {
          const l = page.items.find((l) => l.id === id);
          return (
            <>
              <h1>{l?.name}</h1>
              {l?.privacy}
            </>
          );
        }}
      </Load>
      {t.notice}
      <Load path={path} schema={Page(RecipeSummary)}>
        {(page, refresh) =>
          page.items.length ? (
            <div className="grid">
              {page.items.map((r) => (
                <Card key={r.id} r={r}>
                  <button
                    disabled={t.busy}
                    onClick={() =>
                      t.run(async () => {
                        await api(
                          path + "/items/" + r.id,
                          ok,
                          undefined,
                          "DELETE",
                        );
                        refresh();
                      })
                    }
                  >
                    Remove
                  </button>
                </Card>
              ))}
            </div>
          ) : (
            <p>
              Nothing saved yet. <a href="/recipes">Browse recipes</a>
            </p>
          )
        }
      </Load>
    </main>
  );
}
