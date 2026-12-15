"use client";
import { FeedItem, Page } from "@letmecook/contract";
import { Load } from "../../components/shared";
export default function Feed() {
  return (
    <main className="editor">
      <h1>Activity feed</h1>
      <Load path="/me/feed" schema={Page(FeedItem)}>
        {(page) =>
          page.items.length ? (
            page.items.map((i) => (
              <article key={i.id}>
                <small>{new Date(i.at).toLocaleString()}</small>
                <p>{i.text}</p>
                <div className="row">
                  <a href={"/u/" + i.user.handle}>@{i.user.handle}</a>
                  <a href={"/recipes/" + i.recipe.id}>{i.recipe.title} →</a>
                </div>
              </article>
            ))
          ) : (
            <p>
              Follow cooks to see their activity.{" "}
              <a href="/recipes">Browse recipes</a>
            </p>
          )
        }
      </Load>
    </main>
  );
}
