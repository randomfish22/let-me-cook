import { timingSafeEqual } from "node:crypto";
import { getDb } from "../../../../db/client";
import { cleanup, runDueJobs } from "../../../../server/jobs";

function authorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const given = req.headers.get("authorization") ?? "";
  const want = `Bearer ${secret}`;
  return given.length === want.length && timingSafeEqual(Buffer.from(given), Buffer.from(want));
}

/** Called by Vercel Cron (it sends `Authorization: Bearer $CRON_SECRET`): daily on Hobby, each minute on Pro with JOBS_MODE=queue. See docs/DEPLOY.md. */
export async function GET(req: Request) {
  if (!authorized(req)) return Response.json({ error: { code: "unauthorized", message: "Not allowed" } }, { status: 401 });
  const db = getDb();
  const result = await runDueJobs(db);
  if (new Date().getUTCMinutes() === 0) await cleanup(db);
  return Response.json(result);
}
