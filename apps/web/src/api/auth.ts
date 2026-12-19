import { z } from "zod";
import { isDisposable, issueMagicToken, normalizeEmail, sendMagicLink, verifyTurnstile } from "../server/signup.js";
import type { ApiContext } from "./context.js";
import { HttpError, body, handle, json } from "./http.js";
import { rateLimit } from "./rateLimit.js";

const MagicRequest = z.object({
  email: z.string(),
  turnstileToken: z.string().optional(),
  /** Honeypot: real users never fill this in. */
  website: z.string().optional(),
});

/** The client's IP as set by the host (Vercel sets x-real-ip and overwrites x-forwarded-for). */
const clientIp = (req: Request) => req.headers.get("x-real-ip")?.trim() || req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || null;

export interface AuthDeps {
  fetchImpl?: typeof fetch;
  /** Base URL for the link in the email. */
  baseUrl: string;
}

export const authHandlers = (ctx: ApiContext, deps: AuthDeps) => ({
  /** Request a sign-in link. Always answers the same, so it can't be used to probe which emails exist. */
  requestLink: (req: Request) =>
    handle(async () => {
      const input = await body(req, MagicRequest);
      const ip = clientIp(req);
      await rateLimit(ctx.db, "magicLinkIp", ip ?? "unknown");
      if (input.website) return json({ ok: true }); // bot: pretend it worked
      let email: string;
      try {
        email = normalizeEmail(input.email);
      } catch (e) {
        throw new HttpError(400, "invalid_request", (e as Error).message);
      }
      if (isDisposable(email)) throw new HttpError(400, "disposable_email", "Please use a permanent email address.");
      if (!(await verifyTurnstile(input.turnstileToken, ip, deps.fetchImpl))) throw new HttpError(400, "bot_check_failed", "The bot check failed. Please try again.");
      await rateLimit(ctx.db, "magicLinkEmail", email);
      await rateLimit(ctx.db, "magicLinkGlobal", "site");
      const token = await issueMagicToken(ctx.db, email);
      const link = `${deps.baseUrl}/signin/verify?email=${encodeURIComponent(email)}&token=${encodeURIComponent(token)}`;
      await sendMagicLink(email, link, deps.fetchImpl);
      return json({ ok: true });
    }),
});
