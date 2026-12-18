import { existsSync } from "node:fs";
import { join } from "node:path";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { backfillAutoTags } from "../db/autotag";
import { getDb } from "../db/client";
import { log } from "./observability";

/** Development only: bring the local database up to date with drizzle/. */
export async function autoMigrate() {
  const folder = join(process.cwd(), "drizzle");
  if (!existsSync(folder)) return;
  try {
    await migrate(getDb() as never, { migrationsFolder: folder });
    log("info", "database migrations are up to date", {});
    // Tag recipes saved before auto-tagging existed (idempotent; only touches what changed).
    const n = await backfillAutoTags(getDb());
    if (n) log("info", "auto-tagged existing recipes", { count: n });
  } catch (e) {
    log("error", "automatic migration failed; run pnpm db:migrate", { error: String(e) });
  }
}
