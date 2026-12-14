import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import Google from "next-auth/providers/google";
import { getDb } from "../db/client.js";
import { consumeMagicToken, normalizeEmail, upsertVerifiedUser } from "./signup.js";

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
      return { id: user.id, email };
    },
  }),
  ...(process.env.AUTH_GOOGLE_ID && process.env.AUTH_GOOGLE_SECRET ? [Google] : []),
];

export const { handlers, auth, signIn, signOut } = NextAuth({
  providers,
  session: { strategy: "jwt" },
  pages: { signIn: "/signin" },
  callbacks: {
    async signIn({ account, profile }) {
      if (account?.provider === "google") return profile?.email_verified === true;
      return true;
    },
    async jwt({ token, user, account, profile }) {
      if (account?.provider === "google" && profile?.email) {
        // Map the Google account to our own user row.
        const u = await upsertVerifiedUser(getDb(), normalizeEmail(profile.email), profile.name);
        token.userId = u.id;
      } else if (user?.id) {
        token.userId = user.id;
      }
      return token;
    },
    async session({ session, token }) {
      if (token.userId && session.user) (session.user as { id?: string }).id = String(token.userId);
      return session;
    },
  },
});

/** The signed-in user's id for API routes, or null. */
export async function sessionUserId(_req: Request): Promise<string | null> {
  const session = await auth();
  return (session?.user as { id?: string } | undefined)?.id ?? null;
}
