"use client";
import { Progress } from "@letmecook/contract";
import { Load } from "../../../components/shared";
export default function Chef() {
  return (
    <main className="editor">
      <h1>Chef progress</h1>
      <Load path="/me/progress" schema={Progress}>
        {(p) => (
          <>
            <article>
              <strong>{p.tier.name}</strong>
              <h2>
                {p.points} {p.points === 1 ? "point" : "points"}
              </h2>
              <progress aria-label="Tier progress" value={p.fraction} max="1" />
              {p.nextTier
                ? p.nextTier.pointsNeeded + " points to " + p.nextTier.name
                : "Top tier reached"}
            </article>
            <h2>Recent points</h2>
            {!p.recent.length && <p>No points yet.</p>}
            {p.recent.map((r, i) => (
              <div className="row" key={i}>
                <b>
                  {r.delta > 0 ? "+" : ""}
                  {r.delta}
                </b>
                {r.reason.replaceAll("_", " ")}
                <small>{new Date(r.at).toLocaleString()}</small>
              </div>
            ))}
          </>
        )}
      </Load>
    </main>
  );
}
