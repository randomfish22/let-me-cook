"use client";
import { signIn } from "next-auth/react";
import { useEffect, useRef, useState } from "react";
import { takeNext } from "../../../lib/signinReturn";
export default function Verify() {
  const started = useRef(false),
    [failed, set] = useState(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const q = new URLSearchParams(location.search),
      email = q.get("email"),
      token = q.get("token");
    if (!email || !token) {
      set(true);
      return;
    }
    signIn("magic", { email, token, redirectTo: "/", redirect: false })
      .then((result) => {
        if (result?.error || !result?.ok) set(true);
        else location.replace(takeNext());
      })
      .catch(() => set(true));
  }, []);
  return (
    <main className="narrow">
      {failed ? (
        <>
          <h1>Link unavailable</h1>
          <p>This link may have expired or already been used.</p>
          <a href="/signin">Get another link</a>
        </>
      ) : (
        <p>Signing you in…</p>
      )}
    </main>
  );
}
