import { ApiError, API_VERSION } from "@letmecook/contract";
import { z } from "zod";
import { signinHref } from "./signinReturn";
export class Failure extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly existingRecipeId?: string,
  ) {
    super(message);
  }
}
export const created = z.object({ id: z.string() });
export const ok = z.object({ ok: z.literal(true) });
export async function api<S extends z.ZodTypeAny>(
  path: string,
  schema: S,
  body?: unknown,
  method = body === undefined ? "GET" : "POST",
): Promise<z.output<S>> {
  const res = await fetch("/api/" + API_VERSION + path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
  });
  if (res.status === 401) location.assign(signinHref());
  const data = res.status === 204 ? { ok: true } : await res.json();
  if (!res.ok) {
    const parsed = ApiError.safeParse(data);
    if (parsed.success)
      throw new Failure(
        parsed.data.error.message,
        parsed.data.error.code,
        data.error.existingRecipeId ?? data.existingRecipeId,
      );
    throw new Failure(res.statusText, "http");
  }
  const parsed = schema.safeParse(data);
  if (!parsed.success)
    throw new Failure(
      "Unexpected response from the kitchen. Please try again.",
      "schema",
    );
  return parsed.data;
}
