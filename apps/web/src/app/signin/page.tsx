"use client";
import { signIn, getProviders } from "next-auth/react";
import { useState, useEffect } from "react";
import { useTask } from "../../components/shared";
import { api, ok } from "../../lib/api";
import { rememberNext, safeNext } from "../../lib/signinReturn";
export default function Signin() {
  const [google, enable] = useState(false),
    [sent, set] = useState(false),
    t = useTask(),
    [next, setNext] = useState("/");
  useEffect(() => {
    const n = safeNext(new URLSearchParams(location.search).get("next"));
    setNext(n);
    rememberNext(n);
    getProviders().then((p) => enable(!!p?.google));
  }, []);
  return (
    <main className="narrow">
      <h1>{sent ? "Check your email" : "Sign in"}</h1>
      {sent ? (
        <p>Your sign-in link works once and expires in 15 minutes.</p>
      ) : (
        <>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const form = new FormData(e.currentTarget);
              t.run(async () => {
                await api("/auth/magic", ok, {
                  email: form.get("email"),
                  website: form.get("website"),
                });
                set(true);
              });
            }}
          >
            <label>
              Email address
              <input name="email" type="email" required autoComplete="email" />
            </label>
            <input name="website" type="hidden" value="" />
            <button disabled={t.busy}>Email me a link</button>
            {t.notice}
          </form>
          {google && (
            <button onClick={() => signIn("google", { redirectTo: next })}>
              Continue with Google
            </button>
          )}
        </>
      )}
    </main>
  );
}
