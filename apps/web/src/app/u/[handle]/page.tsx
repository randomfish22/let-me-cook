"use client";
import { useState } from "react";
import { useParams } from "next/navigation";
import { UserProfile, RankedEntry, Page } from "@letmecook/contract";
import { z } from "zod";
import {
  Load,
  Report,
  useTask,
  cuisines,
  Card,
} from "../../../components/shared";
import { api } from "../../../lib/api";
import { FOLLOW } from "../../../lib/labels";
const match = z.object({ overlap: z.number(), percent: z.number().nullable() });
export default function Profile() {
  const { handle } = useParams<{ handle: string }>(),
    path = "/users/" + encodeURIComponent(handle),
    t = useTask();
  const [dimension, tab] = useState("taste"),
    [cuisine, filter] = useState("");
  return (
    <main>
      <Load path={path} schema={UserProfile}>
        {(u, refresh) => (
          <>
            <div className="meta">@{u.handle}</div>
            <h1>{u.displayName}</h1>
            <p>{u.bio}</p>
            <strong>{u.tier.name}</strong> · {u.points}{" "}
            {u.points === 1 ? "point" : "points"}
            <div className="row">
              <a href={"/u/" + u.handle + "/followers"}>
                {u.followers} {FOLLOW.theirFollowers}
              </a>
              <a href={"/u/" + u.handle + "/following"}>
                {u.following} {FOLLOW.following}
              </a>
              {u.viewer && (
                <button
                  disabled={t.busy}
                  onClick={() =>
                    t.run(async () => {
                      await api(
                        path + "/follow",
                        z.object({ following: z.boolean() }),
                        undefined,
                        u.viewer?.follows ? "DELETE" : "POST",
                      );
                      refresh();
                    })
                  }
                >
                  {u.viewer.follows ? FOLLOW.unfollow : FOLLOW.follow}
                </button>
              )}
            </div>
            {t.notice}
            {u.viewer && (
              <Load path={path + "/taste-match"} schema={match}>
                {(m) => (
                  <p>
                    {m.percent === null
                      ? "Rate more of the same recipes to see your taste match."
                      : "You agree on " +
                        m.percent +
                        "% of tastes across " +
                        m.overlap +
                        " shared recipes."}
                  </p>
                )}
              </Load>
            )}
            <Report targetType="user" targetId={u.id} />
            <h2>Cooked</h2>
            <div className="chips">
              {["taste", "ease"].map((k) => (
                <button
                  key={k}
                  aria-pressed={dimension === k}
                  onClick={() => tab(k)}
                >
                  {k === "taste" ? "Tastiest" : "Easiest"}
                </button>
              ))}
              <select
                aria-label="Cuisine"
                onChange={(e) => filter(e.target.value)}
              >
                <option value="">All cuisines</option>
                {cuisines.map((c) => (
                  <option key={c} value={c.toLowerCase()}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <Load
              path={
                path +
                "/rankings?dimension=" +
                dimension +
                "&cuisine=" +
                cuisine
              }
              schema={Page(RankedEntry)}
            >
              {(page) =>
                page.items.length ? (
                  page.items.map((item) => (
                    <div className="rank" key={item.recipe.id}>
                      <b>
                        #{item.rank + 1} · {item.score.toFixed(1)}
                      </b>
                      <Card r={item.recipe} />
                    </div>
                  ))
                ) : (
                  <p>Nothing cooked yet, or this list is private.</p>
                )
              }
            </Load>
          </>
        )}
      </Load>
    </main>
  );
}
