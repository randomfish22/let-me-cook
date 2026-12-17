import { reportError } from "./server/observability";

/**
 * Next.js calls this for errors outside our handlers (pages, rendering). To send errors to Sentry,
 * install @sentry/nextjs and call `setErrorReporter((e, ctx) => Sentry.captureException(e, { extra: ctx }))`
 * inside register().
 */
export async function register() {
  // In local development, apply any new database migrations on start so a
  // pulled branch never runs against old tables. Set AUTO_MIGRATE=0 to skip.
  if (
    process.env.NEXT_RUNTIME === "nodejs" &&
    process.env.NODE_ENV !== "production" &&
    process.env.DATABASE_URL &&
    process.env.AUTO_MIGRATE !== "0"
  ) {
    const { autoMigrate } = await import("./server/autoMigrate");
    await autoMigrate();
  }
}

export async function onRequestError(error: unknown, request: { path: string; method: string }) {
  await reportError(error, { route: `${request.method} ${request.path}` });
}
