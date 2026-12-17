import { getDb } from "./client.js";
import { clearPlaceholders } from "./placeholders.js";

clearPlaceholders(getDb()).then((r) => {
  console.log(`Removed ${r.users} placeholder cooks and ${r.recipes} placeholder recipes. Rescored ${r.rescored} real recipes.`);
  process.exit(0);
});
