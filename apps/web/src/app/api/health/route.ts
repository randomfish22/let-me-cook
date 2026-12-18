import { getDb } from "../../../db/client";
import { checkHealth } from "../../../server/health";
import { reportError } from "../../../server/observability";

export const dynamic = "force-dynamic";

/** For uptime monitors: 200 when the app can reach the database, 503 when it can't. */
export async function GET() {
  try {
    const health = await checkHealth(getDb());
    if (!health.ok) await reportError(new Error("health check: database unreachable"), { route: "GET /api/health" });
    return Response.json(health, { status: health.ok ? 200 : 503, headers: { "cache-control": "no-store" } });
  } catch (e) {
    // e.g. DATABASE_URL missing.
    await reportError(e, { route: "GET /api/health" });
    return Response.json({ ok: false, database: "down" }, { status: 503, headers: { "cache-control": "no-store" } });
  }
}

/** Some monitors only send HEAD. */
export async function HEAD() {
  const res = await GET();
  return new Response(null, { status: res.status, headers: res.headers });
}
