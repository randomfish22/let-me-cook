import { backfillAutoTags } from "./autotag.js";
import { getDb } from "./client.js";

/** `pnpm db:autotag`: tag recipes saved before auto-tagging existed. Safe to run again. */
backfillAutoTags(getDb()).then((n) => {
  console.log(`Auto-tagged ${n} recipes.`);
  process.exit(0);
});
