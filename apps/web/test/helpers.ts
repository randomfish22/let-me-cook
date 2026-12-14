import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "../src/db/schema.js";
import type { Db } from "../src/db/types.js";

/** In-memory Postgres with the real migrations applied. */
export async function testDb(): Promise<Db> {
  const db = drizzle(new PGlite(), { schema });
  await migrate(db, { migrationsFolder: new URL("../drizzle", import.meta.url).pathname });
  return db as unknown as Db;
}

let n = 0;
export async function makeUser(db: Db, handle?: string) {
  const h = handle ?? `user${++n}`;
  const [u] = await db.insert(schema.users).values({ email: `${h}@example.com`, handle: h, displayName: h }).returning();
  return u!;
}

export async function makeRecipe(db: Db, opts: { authorId?: string | null; sourceType?: "original" | "imported" | "imported_verified"; title?: string } = {}) {
  const title = opts.title ?? `Recipe ${++n}`;
  const [r] = await db
    .insert(schema.recipes)
    .values({
      authorId: opts.authorId ?? null,
      sourceType: opts.sourceType ?? "original",
      title,
      ingredients: [{ raw: "1 cup rice", quantity: 1, unit: "cup", name: "rice", note: null }],
      steps: ["Cook it", "Eat it"],
      contentHash: `hash-${title}-${n}`,
    })
    .returning();
  return r!;
}
