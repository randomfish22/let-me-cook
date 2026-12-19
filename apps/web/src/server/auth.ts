import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import Google from "next-auth/providers/google";
import { getDb } from "../db/client.js";
import { consumeMagicToken, normalizeEmail, upsertVerifiedUser } from "./signup.js";
import { isBanned, isBannedEmail, sessionStillValid, sessionVersionOf } from "./sessions.js";

/**
 * Auth.js with JWT sessions. Providers switch on by environment variables:
 *   AUTH_SECRET                              required
 *   AUTH_GOOGLE_ID / AUTH_GOOGLE_SECRET      enables Google
 *   RESEND_API_KEY (+ EMAIL_FROM)            enables sending magic-link emails
 *   TURNSTILE_SECRET                         enables the bot check on sign-up
 * The magic-link provider is always registered; it only works once emails can be sent.
 */
const providers = [
  Credentials({
    id: "magic",
    name: "Email link",
    credentials: { email: {}, token: {} },
    async authorize(raw) {
      const email = normalizeEmail(String(raw?.email ?? ""));
      const token = String(raw?.token ?? "");
      const db = getDb();
      if (!token || !(await consumeMagicToken(db, email, token))) return null;
      const user = await upsertVerifiedUser(db, email);
      if (await isBanned(db, user.id)) return null;
      return { id: user.id, email };
    },
  }),
  ...(process.env.AUTH_GOOGLE_ID && process.env.AUTH_GOOGLE_SECRET ? [Google] : []),
];

export const { handlers, auth, signIn, signOut } = NextAuth({
  providers,
  // Two weeks, renewed at most daily while in use. Every request also re-checks the account
  // (see sessionUserId), so a ban or "sign out everywhere" takes effect at once.
  session: { strategy: "jwt", maxAge: 14 * 24 * 60 * 60, updateAge: 24 * 60 * 60 },
  pages: { signIn: "/signin" },
  callbacks: {
    async signIn({ account, profile }) {
      if (account?.provider === "google") {
        if (profile?.email_verified !== true || !profile.email) return false;
        return !(await isBannedEmail(getDb(), normalizeEmail(profile.email)));
      }
      return true;
    },
    async jwt({ token, user, account, profile }) {
      let signedInAs: string | null = null;
      if (account?.provider === "google" && profile?.email) {
        // Map the Google account to our own user row.
        const u = await upsertVerifiedUser(getDb(), normalizeEmail(profile.email), profile.name);
        signedInAs = u.id;
      } else if (user?.id) {
        signedInAs = user.id;
      }
      if (signedInAs) {
        // Only at sign-in: remember which session version this session belongs to.
        token.userId = signedInAs;
        token.sv = await sessionVersionOf(getDb(), signedInAs);
      }
      return token;
    },
    async session({ session, token }) {
      if (token.userId && session.user) {
        const u = session.user as { id?: string; sv?: number };
        u.id = String(token.userId);
        u.sv = Number(token.sv ?? 0);
      }
      return session;
    },
  },
});

/** The signed-in user's id for API routes, or null. The account must still exist, not be banned, and not have revoked this session. */
export async function sessionUserId(_req: Request): Promise<string | null> {
  const session = await auth();
  const u = session?.user as { id?: string; sv?: number } | undefined;
  if (!u?.id) return null;
  return (await sessionStillValid(getDb(), u.id, Number(u.sv ?? 0))) ? u.id : null;
}
