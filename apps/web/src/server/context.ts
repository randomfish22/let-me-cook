import type { ApiContext } from "../api/context.js";
import { getDb } from "../db/client.js";
import { llmFromEnv } from "./llm.js";

/**
 * Production context. Sessions come from Auth.js (see src/server/auth.ts).
 * In development with ALLOW_DEV_USER=1, an `x-dev-user` header (a user id) works for curl and UI prototyping.
 */
export function getContext(): ApiContext {
  return {
    db: getDb(),
    importer: llmFromEnv(),
    async getUserId(req) {
      // Needs both a non-production build and an explicit opt-in, so a misconfigured deploy can't
      // let anyone act as any user. The dev server sets ALLOW_DEV_USER=1 (see .env.example).
      if (process.env.NODE_ENV !== "production" && process.env.ALLOW_DEV_USER === "1") {
        const dev = req.headers.get("x-dev-user");
        if (dev) return dev;
      }
      const { sessionUserId } = await import("./auth.js");
      return sessionUserId(req);
    },
  };
}
