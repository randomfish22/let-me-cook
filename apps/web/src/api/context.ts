import type { Db } from "../db/types.js";
import { HttpError } from "./http.js";

export interface ApiContext {
  db: Db;
  /** Returns the signed-in user's id, or null. Wired to Auth.js in the app, to a stub in tests. */
  getUserId(req: Request): Promise<string | null>;
}

export async function requireUser(ctx: ApiContext, req: Request): Promise<string> {
  const id = await ctx.getUserId(req);
  if (!id) throw new HttpError(401, "unauthorized", "Sign in to continue");
  return id;
}
