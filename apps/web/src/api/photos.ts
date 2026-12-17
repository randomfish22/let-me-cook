import { MAX_PHOTO_BYTES } from "@letmecook/contract";
import { and, eq, inArray } from "drizzle-orm";
import * as t from "../db/schema.js";
import { requireUser, type ApiContext } from "./context.js";
import { HttpError, handle, json } from "./http.js";
import { rateLimit } from "./rateLimit.js";

const TYPES = ["image/jpeg", "image/png", "image/webp"];

/** Photo ids on a recipe must be the editor's own uploads, or already on that recipe. */
export async function checkPhotos(ctx: ApiContext, userId: string, ids: (string | null)[], already: string[] = []) {
  const wanted = [...new Set(ids.filter((id): id is string => !!id && !already.includes(id)))];
  if (!wanted.length) return;
  const own = await ctx.db.select({ id: t.photos.id }).from(t.photos).where(and(inArray(t.photos.id, wanted), eq(t.photos.userId, userId)));
  if (own.length !== wanted.length) throw new HttpError(400, "invalid_request", "One of the photos isn't yours or no longer exists");
}

export const photoHandlers = (ctx: ApiContext) => ({
  /** Body is the raw image. The browser resizes before sending. */
  upload: (req: Request) =>
    handle(async () => {
      const userId = await requireUser(ctx, req);
      await rateLimit(ctx.db, "photoUpload", userId);
      const mime = (req.headers.get("content-type") ?? "").split(";")[0]!.trim();
      if (!TYPES.includes(mime)) throw new HttpError(415, "unsupported_media", "Photos must be JPEG, PNG or WebP");
      const bytes = Buffer.from(await req.arrayBuffer());
      if (!bytes.length) throw new HttpError(400, "invalid_request", "The photo is empty");
      if (bytes.length > MAX_PHOTO_BYTES) throw new HttpError(413, "too_large", "That photo is too large");
      const [row] = await ctx.db.insert(t.photos).values({ userId, mime, bytes }).returning({ id: t.photos.id });
      return json({ id: row!.id }, 201);
    }),

  show: (_req: Request, id: string) =>
    handle(async () => {
      if (!/^[0-9a-f-]{36}$/i.test(id)) throw new HttpError(404, "not_found", "Photo not found");
      const [p] = await ctx.db.select({ mime: t.photos.mime, bytes: t.photos.bytes }).from(t.photos).where(eq(t.photos.id, id));
      if (!p) throw new HttpError(404, "not_found", "Photo not found");
      return new Response(new Uint8Array(p.bytes), {
        headers: { "content-type": p.mime, "cache-control": "public, max-age=31536000, immutable", "x-content-type-options": "nosniff" },
      });
    }),
});
