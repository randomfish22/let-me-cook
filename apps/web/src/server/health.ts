import { sql } from "drizzle-orm";
import journal from "../../drizzle/meta/_journal.json";
import type { Db } from "../db/types.js";

export interface Health {
  ok: boolean;
  database: "ok" | "down";
  /** "behind" means the deploy's code expects migrations the database hasn't run: run pnpm db:migrate. */
  migrations: "up_to_date" | "behind" | "unknown";
  latencyMs: number | null;
  version: string | null;
}

/**
 * For uptime monitors and deploy checks. Unhealthy (503) only when the database is
 * unreachable; pending migrations are reported but don't fail the check, so a monitor
 * doesn't page while a migration is being run.
 */
export async function checkHealth(db: Db): Promise<Health> {
  const version = process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? null;
  const started = Date.now();
  try {
    await db.execute(sql`select 1`);
  } catch {
    return { ok: false, database: "down", migrations: "unknown", latencyMs: null, version };
  }
  const latencyMs = Date.now() - started;
  let migrations: Health["migrations"] = "unknown";
  try {
    const res = (await db.execute(sql`select count(*)::int as n from drizzle.__drizzle_migrations`)) as unknown;
    const rows = Array.isArray(res) ? res : ((res as { rows?: unknown[] }).rows ?? []);
    const applied = Number((rows[0] as { n?: number } | undefined)?.n ?? NaN);
    if (Number.isFinite(applied)) migrations = applied >= journal.entries.length ? "up_to_date" : "behind";
  } catch {
    // Table missing (migrations never run through drizzle) or no permission: leave unknown.
  }
  return { ok: true, database: "ok", migrations, latencyMs, version };
}
