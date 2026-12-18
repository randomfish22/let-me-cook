"use client";
import { useParams } from "next/navigation";
import { Page, UserProfile } from "@letmecook/contract";
import { Load } from "./shared";
import { FOLLOW } from "../lib/labels";
import { Avatar } from "./avatar";
const users = Page(
  UserProfile.pick({
    id: true,
    handle: true,
    displayName: true,
    avatarUrl: true,
  }),
);
export function Connections({ kind }: { kind: "followers" | "following" }) {
  const { handle } = useParams<{ handle: string }>();
  return (
    <main className="editor">
      <a href={"/u/" + handle}>@{handle}</a>
      <h1>{kind === "followers" ? FOLLOW.theirFollowers : FOLLOW.following}</h1>
      <Load
        path={"/users/" + encodeURIComponent(handle) + "/" + kind}
        schema={users}
      >
        {(p) =>
          p.items.length ? (
            p.items.map((u) => (
              <article key={u.id}>
                <a className="person" href={"/u/" + u.handle}>
                  <Avatar
                    url={u.avatarUrl}
                    name={u.displayName}
                    handle={u.handle}
                    size={40}
                  />
                  {u.displayName} · @{u.handle}
                </a>
              </article>
            ))
          ) : (
            <p>No connections yet.</p>
          )
        }
      </Load>
    </main>
  );
}
