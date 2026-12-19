import { MAX_PHOTO_BYTES, photoUrl } from "@letmecook/contract";
import sharp from "sharp";
import { and, eq, inArray, sql } from "drizzle-orm";
import * as t from "../db/schema.js";
import { requireUser, type ApiContext } from "./context.js";
import { HttpError, handle, json, readBody } from "./http.js";
import { rateLimit } from "./rateLimit.js";

const TYPES = ["image/jpeg", "image/png", "image/webp"];

/** Every account's photos together may use this much storage (after re-encoding). Tune here. */
export const photoLimits = { accountBytes: 100 * 1024 * 1024 };
/** Longest side of a stored photo, and the most pixels we'll decode. */
const MAX_SIDE = 2400;
const MAX_INPUT_PIXELS = 50_000_000;

/** The file's first bytes must match the type it claims to be. */
function signatureMatches(mime: string, b: Buffer): boolean {
  if (mime === "image/jpeg") return b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
  if (mime === "image/png") return b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (mime === "image/webp") return b.length > 12 && b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP";
  return false;
}

/**
 * Decode with sharp and re-encode as a fresh JPEG: drops EXIF/GPS and every other piece of
 * metadata, flattens animation to one frame, caps size, and turns anything that isn't really
 * an image into a 415 instead of storing it.
 */
export async function reencodePhoto(mime: string, bytes: Buffer): Promise<Buffer> {
  if (!signatureMatches(mime, bytes)) throw new HttpError(415, "unsupported_media", "That file isn't a JPEG, PNG or WebP image");
  try {
    return await sharp(bytes, { limitInputPixels: MAX_INPUT_PIXELS, failOn: "error", animated: false })
      .rotate() // apply the camera's orientation before the metadata that carries it is dropped
      .resize({ width: MAX_SIDE, height: MAX_SIDE, fit: "inside", withoutEnlargement: true })
      .flatten({ background: "#ffffff" })
      .jpeg({ quality: 85, mozjpeg: true })
      .timeout({ seconds: 10 })
      .toBuffer();
  } catch {
    throw new HttpError(415, "unsupported_media", "We couldn't read that image. Try a different photo.");
  }
}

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
  const bytes = Buffer.from(await readBody(req, MAX_PHOTO_BYTES));
  if (!bytes.length) throw new HttpError(400, "invalid_request", "The photo is empty");
  if (bytes.length > MAX_PHOTO_BYTES) throw new HttpError(413, "too_large", "That photo is too large");
  const clean = await reencodePhoto(mime, bytes);
  const [{ used }] = (await ctx.db
    .select({ used: sql<number>`coalesce(sum(octet_length(${t.photos.bytes})), 0)::bigint` })
    .from(t.photos)
    .where(eq(t.photos.userId, userId))) as [{ used: number }];
  if (Number(used) + clean.length > photoLimits.accountBytes) {
    throw new HttpError(413, "storage_full", "You've used all your photo storage. Remove some photos from your recipes first.");
  }
  const [row] = await ctx.db.insert(t.photos).values({ userId, mime: "image/jpeg", bytes: clean }).returning({ id: t.photos.id });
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
      // A photo whose only recipes were taken down goes with them (unless it's also someone's avatar).
      const uses = (status: "removed" | "live") =>
        sql<boolean>`exists (select 1 from ${t.recipes} r where (${id}::uuid = any(r.photos) or r.step_photos ? ${id}) and r.status ${sql.raw(status === "removed" ? "=" : "<>")} 'removed')`;
      const [p] = await ctx.db
        .select({
          mime: t.photos.mime,
          bytes: t.photos.bytes,
          onRemoved: uses("removed"),
          onLive: uses("live"),
          avatar: sql<boolean>`exists (select 1 from ${t.users} u where u.avatar_url = ${photoUrl(id)})`,
        })
        .from(t.photos)
        .where(eq(t.photos.id, id));
      if (!p) throw new HttpError(404, "not_found", "Photo not found");
      if (p.onRemoved && !p.onLive && !p.avatar) throw new HttpError(404, "not_found", "Photo not found");
      return new Response(new Uint8Array(p.bytes), {
        headers: {
          "content-type": p.mime,
          // A day, not a year, so a takedown or deleted avatar stops showing within a day even in caches.
          "cache-control": "public, max-age=86400",
          "x-content-type-options": "nosniff",
          "content-security-policy": "default-src 'none'; sandbox",
        },
      });
    }),
});
