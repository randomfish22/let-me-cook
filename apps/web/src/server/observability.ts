/**
 * Logging and error reporting hooks. Logs are one JSON object per line, which Vercel and most
 * log tools index well. Error reporting is a pluggable function: register Sentry (or anything
 * else) once at startup with `setErrorReporter`, see src/instrumentation.ts.
 */

export type Level = "debug" | "info" | "warn" | "error";
const ORDER: Record<Level, number> = { debug: 0, info: 1, warn: 2, error: 3 };

const minLevel = (): Level => {
  const l = process.env.LOG_LEVEL as Level | undefined;
  return l && l in ORDER ? l : process.env.NODE_ENV === "test" ? "error" : "info";
};

/** Keys whose values must never reach the logs. */
const SECRET_KEY = /pass|secret|token|authorization|cookie|api[-_]?key|email/i;

export function redact(value: unknown, depth = 0): unknown {
  if (depth > 4 || value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.slice(0, 20).map((v) => redact(v, depth + 1));
  return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, SECRET_KEY.test(k) ? "[redacted]" : redact(v, depth + 1)]));
}

export function log(level: Level, message: string, fields: Record<string, unknown> = {}, sink: (line: string) => void = console.log): void {
  if (ORDER[level] < ORDER[minLevel()]) return;
  sink(JSON.stringify({ level, time: new Date().toISOString(), message, ...(redact(fields) as object) }));
}

export interface ErrorContext {
  requestId?: string;
  route?: string;
  userId?: string | null;
  [key: string]: unknown;
}

export type ErrorReporter = (error: unknown, context: ErrorContext) => void | Promise<void>;

/**
 * Database errors quote the failed query's parameters ("params: ..."), which can hold emails,
 * token hashes or private text. Keep the query shape, drop the values, and mask stray emails.
 */
export function scrubErrorText(text: string): string {
  return text.replace(/params:[^\n]*/gi, "params: [redacted]").replace(/[^\s@"'<>(),;:]+@[^\s@"'<>(),;:]+\.[a-z]{2,}/gi, "[email]");
}

let reporter: ErrorReporter = (error, context) => {
  const message = error instanceof Error ? error.message : String(error);
  const stack = error instanceof Error ? error.stack : undefined;
  const cause = error instanceof Error && error.cause instanceof Error ? error.cause.message : undefined;
  log("error", scrubErrorText(message), {
    ...context,
    stack: stack ? scrubErrorText(stack) : undefined,
    cause: cause ? scrubErrorText(cause) : undefined,
  });
};

/** Replace the reporter, for example with a Sentry call. Returns the previous one. */
export function setErrorReporter(next: ErrorReporter): ErrorReporter {
  const prev = reporter;
  reporter = next;
  return prev;
}

/** Never throws: reporting must not turn one failure into two. */
export async function reportError(error: unknown, context: ErrorContext = {}): Promise<void> {
  try {
    await reporter(error, context);
  } catch (e) {
    console.error("error reporter failed", e);
  }
}

export const newRequestId = () => crypto.randomUUID();
