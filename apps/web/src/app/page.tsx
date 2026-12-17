"use client";
import { useSession } from "next-auth/react";
import { Cards } from "../components/shared";
export default function Home() {
  const { status } = useSession();
  return (
    <main>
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
        <svg
          aria-hidden="true"
          viewBox="0 0 300 210"
          fill="none"
          stroke="#34261c"
          strokeWidth="5"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <ellipse
            cx="153"
            cy="186"
            rx="119"
            ry="10"
            fill="#e5ad57"
            stroke="none"
          />
          <g transform="rotate(-7 150 115)">
            <path
              d="M56 116Q1 87 27 132L65 146M244 116Q299 87 273 132L235 146"
              fill="#fff6dc"
            />
            <path
              d="M47 101Q54 190 115 185H188Q245 184 253 101Z"
              fill="#e84a25"
            />
            <ellipse cx="150" cy="101" rx="103" ry="20" fill="#fff6dc" />
            <path d="M76 130Q81 153 100 163" stroke="#ffbc81" strokeWidth="9" />
            <path d="M186 106L258 22Q278 9 274 33L205 108" fill="#aa643b" />
            <path
              d="M80 109Q85 79 121 98Q136 67 165 104Q178 87 191 102"
              fill="#ffc348"
            />
            <path d="M110 70C86 45 128 46 108 22M150 68C124 38 170 39 150 10M181 70Q165 58 186 41" />
            <path d="M33 42V72M18 57H48M264 157V181M252 169H276" />
          </g>
        </svg>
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
