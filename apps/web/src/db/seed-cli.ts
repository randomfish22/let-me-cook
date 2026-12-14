import { getDb } from "./client.js";
import { seed } from "./seed.js";

seed(getDb()).then((r) => {
  console.log("Seeded", r);
  process.exit(0);
});
