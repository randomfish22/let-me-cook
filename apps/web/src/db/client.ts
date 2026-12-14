import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema.js";
import type { Db } from "./types.js";

let cached: Db | null = null;

/** Shared connection. Neon and Vercel work fine with a small pool. */
export function getDb(): Db {
  if (cached) return cached;
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  cached = drizzle(postgres(url, { max: 5 }), { schema }) as unknown as Db;
  return cached;
}
