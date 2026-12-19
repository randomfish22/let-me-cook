import { ZodError, type ZodTypeAny, type z } from "zod";
import { NotFoundError } from "../services/ratings.js";
import { rating } from "@letmecook/core";
import { log, newRequestId, reportError } from "../server/observability.js";

export class HttpError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

export const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });

export const errorResponse = (status: number, code: string, message: string) =>
  json({ error: { code, message } }, status);

/** Largest JSON body any endpoint accepts. A full recipe at the input limits is well under this. */
export const MAX_JSON_BYTES = 512 * 1024;

/** Read a request body, refusing (413) once it passes `maxBytes` instead of buffering all of it. */
export async function readBody(req: Request, maxBytes: number): Promise<Uint8Array> {
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (declared > maxBytes) throw new HttpError(413, "too_large", "That request is too large");
  const reader = req.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new HttpError(413, "too_large", "That request is too large");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

/** Parse a JSON body with a contract schema. */
export async function body<S extends ZodTypeAny>(req: Request, schema: S): Promise<z.infer<S>> {
  const bytes = await readBody(req, MAX_JSON_BYTES);
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new HttpError(400, "bad_json", "Request body must be valid JSON");
  }
  return schema.parse(raw);
}

export function query<S extends ZodTypeAny>(req: Request, schema: S): z.infer<S> {
  return schema.parse(Object.fromEntries(new URL(req.url).searchParams));
}

/**
 * Wrap a handler so every failure becomes the contract's error shape. Unexpected errors are sent
 * to the error reporter; the response carries a request id the person can quote to support.
 */
/** Postgres "undefined column" or "undefined table": the migrations haven't been applied. */
function isOutdatedDb(e: unknown): boolean {
  for (let x: unknown = e, i = 0; x && i < 4; i++) {
    const code = (x as { code?: unknown }).code;
    if (code === "42703" || code === "42P01") return true;
    x = (x as { cause?: unknown }).cause;
  }
  return false;
}

export function handle(fn: () => Promise<Response>): Promise<Response> {
  const requestId = newRequestId();
  const started = Date.now();
  return fn()
    .then((res) => {
      res.headers.set("x-request-id", requestId);
      const ms = Date.now() - started;
      if (ms > 1500) log("warn", "slow request", { requestId, ms, status: res.status });
      return res;
    })
    .catch(async (e: unknown) => {
      let res: Response;
      if (e instanceof HttpError) res = errorResponse(e.status, e.code, e.message);
      else if (e instanceof NotFoundError) res = errorResponse(404, "not_found", e.message);
      else if (e instanceof rating.RatingError) res = errorResponse(409, "rating_conflict", e.message);
      else if (e instanceof ZodError) res = errorResponse(400, "invalid_request", e.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; "));
      else if (isOutdatedDb(e)) {
        await reportError(e, { requestId });
        res = errorResponse(503, "db_outdated", "The database needs an update. Run pnpm db:migrate, then reload.");
      } else {
        await reportError(e, { requestId });
        res = errorResponse(500, "internal", `Something went wrong. Reference: ${requestId}`);
      }
      res.headers.set("x-request-id", requestId);
      return res;
    });
}
