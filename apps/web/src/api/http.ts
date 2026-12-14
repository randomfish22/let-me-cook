import { ZodError, type ZodTypeAny, type z } from "zod";
import { NotFoundError } from "../services/ratings.js";
import { rating } from "@letmecook/core";

export class HttpError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

export const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });

export const errorResponse = (status: number, code: string, message: string) =>
  json({ error: { code, message } }, status);

/** Parse a JSON body with a contract schema. */
export async function body<S extends ZodTypeAny>(req: Request, schema: S): Promise<z.infer<S>> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    throw new HttpError(400, "bad_json", "Request body must be valid JSON");
  }
  return schema.parse(raw);
}

export function query<S extends ZodTypeAny>(req: Request, schema: S): z.infer<S> {
  return schema.parse(Object.fromEntries(new URL(req.url).searchParams));
}

/** Wrap a handler so every failure becomes the contract's error shape. */
export function handle(fn: () => Promise<Response>): Promise<Response> {
  return fn().catch((e: unknown) => {
    if (e instanceof HttpError) return errorResponse(e.status, e.code, e.message);
    if (e instanceof NotFoundError) return errorResponse(404, "not_found", e.message);
    if (e instanceof rating.RatingError) return errorResponse(409, "rating_conflict", e.message);
    if (e instanceof ZodError) return errorResponse(400, "invalid_request", e.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; "));
    console.error(e);
    return errorResponse(500, "internal", "Something went wrong");
  });
}
