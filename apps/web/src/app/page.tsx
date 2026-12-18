"use client";
import { useSession } from "next-auth/react";
import { Cards } from "../components/shared";
export default function Home() {
  const { status } = useSession();
  return (
    <main className="illustrated discover">
      <section className="hero">
        <div>
          <div className="meta">Let Me Cook • Discover</div>
          <h1>What’s cooking?</h1>
          <form className="row" action="/search">
            <input
              name="q"
              aria-label="Search recipes"
              placeholder="Search recipes…"
            />
            <button>Search</button>
          </form>
          {status === "unauthenticated" && (
            <p>
              <a href="/signin">Sign in</a> to rate recipes and get personal
              picks.
            </p>
          )}
        </div>
      </section>
      <div className="row">
        <h2>Trending now</h2>
        <a href="/search">Search all →</a>
      </div>
      <Cards path="/discover/trending" quiet />
      {status === "authenticated" && (
        <>
          <div className="row">
            <h2>Friends’ picks</h2>
            <a href="/feed">What your Go-tos are cooking →</a>
          </div>
          <Cards
            quiet
            path="/discover/friends"
            empty="Follow cooks from their recipe pages to see their picks here."
          />
          <h2>For you</h2>
          <Cards path="/discover/for-you" quiet />
        </>
      )}
    </main>
  );
}
