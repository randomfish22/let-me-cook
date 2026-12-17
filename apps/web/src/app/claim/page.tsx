"use client";
import { useState } from "react";
import { Combo } from "../../components/combo";
import { z } from "zod";
import { DomainClaim } from "@letmecook/contract";
import { api } from "../../lib/api";
import { useTask } from "../../components/shared";
const bulk = z.object({
  results: z.array(
    z.object({
      url: z.string(),
      status: z.string(),
      recipeId: z.string().optional(),
      reason: z.string().optional(),
    }),
  ),
});
export default function Claim() {
  const [claim, set] = useState<z.infer<typeof DomainClaim>>(),
    [batch, show] = useState<z.infer<typeof bulk>>(),
    t = useTask();
  return (
    <main className="editor">
      <h1>Claim your website</h1>
      {!claim ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            t.run(async () =>
              set(
                await api("/domain-claims", DomainClaim, {
                  domain: f.get("domain"),
                  method: f.get("method"),
                }),
              ),
            );
          }}
        >
          <label>
            Domain
            <input
              name="domain"
              placeholder="example.com"
              required
              minLength={3}
            />
          </label>
          <Combo
            label="Verification method"
            name="method"
            defaultValue="dns"
            options={[
              { value: "dns", label: "DNS TXT record" },
              { value: "meta", label: "Meta tag" },
              { value: "file", label: "File" },
            ]}
          />
          <button disabled={t.busy}>Get instructions</button>
        </form>
      ) : (
        <>
          <h2>{claim.domain}</h2>
          {claim.status !== "verified" ? (
            <>
              <p className="instructions">{claim.instructions}</p>
              <p>
                Token <code>{claim.token}</code>
              </p>
              <button
                disabled={t.busy}
                onClick={() =>
                  t.run(async () =>
                    set(
                      await api(
                        "/domain-claims/" + claim.id + "/verify",
                        DomainClaim,
                        {},
                      ),
                    ),
                  )
                }
              >
                Verify
              </button>
            </>
          ) : (
            <>
              <strong>✓ Verified</strong>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const urls = String(new FormData(e.currentTarget).get("urls"))
                    .split(/\s+/)
                    .filter(Boolean);
                  show(undefined);
                  t.run(async () =>
                    show(
                      await api(
                        "/domain-claims/" + claim.id + "/import",
                        bulk,
                        urls.length ? { urls } : {},
                      ),
                    ),
                  );
                }}
              >
                <label>
                  Recipe URLs (one per line, up to 50). Leave blank to use your
                  sitemap.
                  <textarea name="urls" rows={5} />
                </label>
                <button disabled={t.busy}>Import recipes</button>
              </form>
              {batch && !batch.results.length && <p>No recipes found.</p>}
              {batch?.results.map((r, i) => (
                <article key={i}>
                  {r.url} · {r.status} {r.reason}{" "}
                  {r.recipeId && (
                    <a href={"/recipes/" + r.recipeId}>View recipe</a>
                  )}
                </article>
              ))}
            </>
          )}
        </>
      )}
      {t.notice}
    </main>
  );
}
