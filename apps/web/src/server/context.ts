import type { ApiContext } from "../api/context.js";
import { getDb } from "../db/client.js";
import { llmFromEnv } from "./llm.js";

/**
 * Production context. Sessions come from Auth.js (see src/server/auth.ts).
 * Outside production, an `x-dev-user` header (a user id) works for curl and UI prototyping.
 */
export function getContext(): ApiContext {
  return {
    db: getDb(),
    importer: llmFromEnv(),
    async getUserId(req) {
      if (process.env.NODE_ENV !== "production") {
        const dev = req.headers.get("x-dev-user");
        if (dev) return dev;
      }
      const { sessionUserId } = await import("./auth.js");
      return sessionUserId(req);
    },
  };
}
