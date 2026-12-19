"use client";
import { signIn, getProviders } from "next-auth/react";
import Script from "next/script";
import { useState, useEffect } from "react";
import { useTask } from "../../components/shared";
import { api, ok } from "../../lib/api";
import { rememberNext, safeNext } from "../../lib/signinReturn";
/** Cloudflare Turnstile bot check. Shown only when the site key is configured (see docs/DEPLOY.md). */
const TURNSTILE_SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;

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
                try {
                  await api("/auth/magic", ok, {
                    email: form.get("email"),
                    website: form.get("website"),
                    turnstileToken: form.get("cf-turnstile-response") || undefined,
                  });
                } finally {
                  // A Turnstile token works once; get a fresh one for the next try.
                  (window as { turnstile?: { reset(): void } }).turnstile?.reset();
                }
                set(true);
              });
            }}
          >
            <label>
              Email address
              <input name="email" type="email" required autoComplete="email" />
            </label>
            <input name="website" type="hidden" value="" />
            {TURNSTILE_SITE_KEY && (
              <>
                <Script src="https://challenges.cloudflare.com/turnstile/v0/api.js" strategy="afterInteractive" />
                <div className="cf-turnstile" data-sitekey={TURNSTILE_SITE_KEY} />
              </>
            )}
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
