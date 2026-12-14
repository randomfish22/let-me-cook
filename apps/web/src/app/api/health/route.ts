import { sql } from "drizzle-orm";
import { getDb } from "../../../db/client";
import { reportError } from "../../../server/observability";

/** For uptime monitors: 200 when the app can reach the database. */
export async function GET() {
  try {
    await getDb().execute(sql`select 1`);
    return Response.json({ ok: true });
  } catch (e) {
    await reportError(e, { route: "GET /api/health" });
    return Response.json({ ok: false }, { status: 503 });
  }
}
