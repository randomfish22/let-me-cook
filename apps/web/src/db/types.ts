import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import type * as schema from "./schema.js";

/** Works with postgres-js in production and PGlite in tests. */
export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;
