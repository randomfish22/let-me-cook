import { MAX_PHOTO_BYTES, photoUrl } from "@letmecook/contract";
import { and, eq, inArray, sql } from "drizzle-orm";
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

/** Checks and saves a raw image request body as one of the user's photos. */
async function storePhoto(ctx: ApiContext, req: Request, userId: string): Promise<string> {
  await rateLimit(ctx.db, "photoUpload", userId);
  const mime = (req.headers.get("content-type") ?? "").split(";")[0]!.trim();
  if (!TYPES.includes(mime)) throw new HttpError(415, "unsupported_media", "Photos must be JPEG, PNG or WebP");
  const bytes = Buffer.from(await req.arrayBuffer());
  if (!bytes.length) throw new HttpError(400, "invalid_request", "The photo is empty");
  if (bytes.length > MAX_PHOTO_BYTES) throw new HttpError(413, "too_large", "That photo is too large");
  const [row] = await ctx.db.insert(t.photos).values({ userId, mime, bytes }).returning({ id: t.photos.id });
  return row!.id;
}

/** The photo id inside an avatar URL that points at one of our own uploads. */
const avatarPhotoId = (url: string | null | undefined) =>
  url?.startsWith(photoUrl("")) ? url.slice(photoUrl("").length).match(/^[0-9a-f-]{36}$/i)?.[0] : undefined;

/** Swaps the user's avatar and deletes the old uploaded one, unless a recipe also uses that photo. */
export async function setAvatar(ctx: ApiContext, userId: string, url: string | null) {
  const [u] = await ctx.db.select({ avatarUrl: t.users.avatarUrl }).from(t.users).where(eq(t.users.id, userId));
  await ctx.db.update(t.users).set({ avatarUrl: url }).where(eq(t.users.id, userId));
  const old = avatarPhotoId(u?.avatarUrl);
  if (!old || u?.avatarUrl === url) return;
  await ctx.db
    .delete(t.photos)
    .where(
      and(
        eq(t.photos.id, old),
        eq(t.photos.userId, userId),
        sql`not exists (select 1 from ${t.recipes} r where ${old}::uuid = any(r.photos) or r.step_photos ? ${old})`,
      ),
    );
}

export const photoHandlers = (ctx: ApiContext) => ({
  /** Body is the raw image. The browser resizes before sending. */
  upload: (req: Request) =>
    handle(async () => {
      const userId = await requireUser(ctx, req);
      return json({ id: await storePhoto(ctx, req, userId) }, 201);
    }),

  /** PUT /me/avatar: body is the raw image (the browser crops it square). Replaces any earlier photo. */
  putAvatar: (req: Request) =>
    handle(async () => {
      const userId = await requireUser(ctx, req);
      await rateLimit(ctx.db, "profileUpdate", userId);
      const url = photoUrl(await storePhoto(ctx, req, userId));
      await setAvatar(ctx, userId, url);
      return json({ avatarUrl: url });
    }),

  /** DELETE /me/avatar: back to the default initials avatar. */
  deleteAvatar: (req: Request) =>
    handle(async () => {
      const userId = await requireUser(ctx, req);
      await rateLimit(ctx.db, "profileUpdate", userId);
      await setAvatar(ctx, userId, null);
      return json({ avatarUrl: null });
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
