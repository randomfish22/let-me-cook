"use client";
import { useState } from "react";
import { z } from "zod";
import { RecipeSummary } from "@letmecook/contract";
import { Load, useTask } from "../../components/shared";
import { api, ok } from "../../lib/api";
const queue = z.object({
  reports: z.array(
    z.object({
      id: z.string(),
      targetId: z.string(),
      targetType: z.string(),
      reason: z.string(),
      details: z.string().nullable(),
    }),
  ),
  flaggedRecipes: z.array(RecipeSummary.pick({ id: true, title: true })),
});
export default function Admin() {
  const t = useTask(),
    [message, set] = useState("");
  return (
    <main className="editor">
      <Load path="/admin/reports" schema={queue} hideForbidden>
        {(q, refresh) => (
          <>
            <h1>Moderation</h1>
            {t.notice}
            <p role="status">{message}</p>
            {!q.reports.length && <p>No open reports.</p>}
            {q.reports.map((r) => (
              <article key={r.id}>
                <h3>{r.reason}</h3>
                {r.targetType === "recipe" ? (
                  <a href={"/recipes/" + r.targetId}>Review recipe</a>
                ) : (
                  "User " + r.targetId
                )}
                <p>{r.details}</p>
                <div className="chips">
                  {(r.targetType === "recipe"
                    ? ["dismiss", "remove", "remove_and_block_domain"]
                    : ["dismiss"]
                  ).map((action) => (
                    <button
                      key={action}
                      disabled={t.busy}
                      onClick={() => {
                        if (
                          action !== "dismiss" &&
                          !confirm(
                            "Remove recipe and reverse points" +
                              (action === "remove"
                                ? "?"
                                : " and block its domain?"),
                          )
                        )
                          return;
                        t.run(async () => {
                          await api("/admin/reports/" + r.id + "/resolve", ok, {
                            action,
                          });
                          set("Report resolved");
                          refresh();
                        });
                      }}
                    >
                      {action.replaceAll("_", " ")}
                    </button>
                  ))}
                </div>
              </article>
            ))}
            <h2>Possible copies</h2>
            {q.flaggedRecipes.map((r) => (
              <p key={r.id}>
                <a href={"/recipes/" + r.id}>{r.title}</a>
              </p>
            ))}
            <h2>Block domain</h2>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const form = e.currentTarget,
                  f = new FormData(form);
                t.run(async () => {
                  await api("/admin/blocked-domains", ok, {
                    domain: f.get("domain"),
                    reason: f.get("reason"),
                  });
                  set("Domain blocked");
                  form.reset();
                });
              }}
            >
              <label>
                Domain
                <input name="domain" required minLength={3} />
              </label>
              <label>
                Reason
                <input name="reason" required minLength={2} />
              </label>
              <button disabled={t.busy}>Block domain</button>
            </form>
          </>
        )}
      </Load>
    </main>
  );
}
