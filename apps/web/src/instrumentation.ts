import { reportError } from "./server/observability";

/**
 * Next.js calls this for errors outside our handlers (pages, rendering). To send errors to Sentry,
 * install @sentry/nextjs and call `setErrorReporter((e, ctx) => Sentry.captureException(e, { extra: ctx }))`
 * inside register().
 */
export async function register() {}

export async function onRequestError(error: unknown, request: { path: string; method: string }) {
  await reportError(error, { route: `${request.method} ${request.path}` });
}
