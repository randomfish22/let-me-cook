/**
 * Auto-tagging: derive search tags, and fill in missing cuisine, meal type and
 * diet labels, from a recipe's own data (title, ingredients, steps, times).
 *
 * Everything here is a keyword heuristic, kept deliberately conservative:
 * - A cuisine or meal type is only guessed when the author left it blank and
 *   the evidence is strong (a title word, or several signature ingredients).
 * - Diet labels: only vegetarian, vegan and pescatarian are inferred, from the
 *   absence of meat, fish and animal products. Allergy labels (gluten-free,
 *   dairy-free, nut-free) are never inferred; a wrong one could hurt someone,
 *   so they come only from the author.
 * - Author-provided values always win; auto values only add.
 */

export interface TagInput {
  title: string;
  description?: string | null;
  cuisine?: string | null;
  mealType?: string | null;
  prepMin?: number | null;
  cookMin?: number | null;
  ingredients: { raw: string; name?: string | null }[];
  steps: string[];
  dietary?: string[];
  tags?: string[];
}

export interface AutoTags {
  /** Lowercase search tags, author tags first, de-duplicated. */
  tags: string[];
  /** The author's cuisine, or a confident guess, or null. */
  cuisine: string | null;
  /** The author's meal type, or a confident guess, or null. */
  mealType: string | null;
  /** The author's labels plus inferred diet labels (vegetarian / vegan / pescatarian only). */
  dietary: string[];
}

/** Tunables. Keep in step with the Search filters (apps/web/src/components/shared.tsx). */
export const AUTO_TAG_CONFIG = {
  /** Total time at or under this many minutes earns "quick". */
  quickMin: 30,
  /** Ingredient-name tags kept per recipe. */
  maxIngredientTags: 6,
  /** Signature ingredients needed to guess a cuisine without a title word. */
  cuisineIngredientHits: 2,
};

// ---- word lists ---------------------------------------------------------------

const MEAT = [
  "beef", "steak", "pork", "bacon", "ham", "prosciutto", "pancetta", "chorizo", "salami", "pepperoni", "sausage",
  "chicken", "turkey", "duck", "lamb", "mutton", "veal", "goat", "venison", "rabbit", "meatball", "ground meat", "minced beef", "minced pork", "minced lamb",
  "brisket", "ribs", "chuck", "sirloin", "short rib", "oxtail", "liver", "gelatin", "lard", "bone broth",
  "chicken stock", "chicken broth", "beef stock", "beef broth", "guanciale", "pastrami", "hot dog", "carnitas",
];
const FISH = [
  "fish", "salmon", "tuna", "cod", "halibut", "tilapia", "trout", "sardine", "anchov", "mackerel", "haddock", "snapper",
  "bass", "shrimp", "prawn", "crab", "lobster", "scallop", "clam", "mussel", "oyster", "squid", "calamari", "octopus",
  "fish sauce", "oyster sauce", "worcestershire", "bonito", "dashi", "caviar", "roe",
];
const ANIMAL = [
  "milk", "butter", "cream", "cheese", "yogurt", "yoghurt", "egg", "honey", "ghee", "buttermilk", "parmesan", "mozzarella",
  "cheddar", "ricotta", "feta", "mayonnaise", "mayo", "custard", "whey", "creme fraiche", "crème fraîche", "mascarpone",
];
/** Could be meat-based or not ("2 cups stock"). Without a plant qualifier, no diet label is guessed. */
const AMBIGUOUS = ["broth", "stock", "bouillon"];
const PLANT_QUALIFIERS = ["vegetable", "veggie", "mushroom", "vegan", "kombu", "miso"];

/** Plant versions that contain an animal word but are fine for vegans. */
const PLANT_EXCEPTIONS = [
  "coconut milk", "almond milk", "oat milk", "soy milk", "rice milk", "cashew milk", "coconut cream", "peanut butter",
  "almond butter", "cashew butter", "nut butter", "apple butter", "cocoa butter", "vegan", "plant-based", "dairy-free",
  "eggplant", "egg-free", "cream of tartar", "honeydew", "butternut", "butter bean", "butter lettuce", "cream soda",
];

const CUISINES: { name: string; title: string[]; ingredients: string[] }[] = [
  { name: "Italian", title: ["pasta", "risotto", "lasagna", "lasagne", "carbonara", "bolognese", "pizza", "gnocchi", "focaccia", "tiramisu", "pesto", "parmigiana", "minestrone", "osso buco", "cacio e pepe", "arrabbiata", "bruschetta", "panna cotta", "ravioli", "tortellini", "penne", "spaghetti", "linguine", "fettuccine", "rigatoni"], ingredients: ["parmesan", "basil", "mozzarella", "prosciutto", "pancetta", "ricotta", "arborio", "balsamic", "oregano", "pecorino"] },
  { name: "Mexican", title: ["taco", "burrito", "enchilada", "quesadilla", "fajita", "salsa", "guacamole", "tamale", "pozole", "mole", "carnitas", "chilaquiles", "elote", "tostada", "nachos", "churro", "birria"], ingredients: ["tortilla", "jalapeño", "jalapeno", "cilantro", "cumin", "black beans", "chipotle", "queso fresco", "lime", "avocado", "ancho", "poblano"] },
  { name: "Indian", title: ["curry", "masala", "tikka", "dal", "dhal", "biryani", "korma", "vindaloo", "paneer", "samosa", "naan", "chana", "aloo", "saag", "raita", "chutney", "pakora", "dosa", "rogan josh"], ingredients: ["garam masala", "turmeric", "cumin", "cardamom", "ghee", "paneer", "fenugreek", "curry leaves", "basmati", "coriander", "mustard seed"] },
  { name: "Japanese", title: ["sushi", "ramen", "teriyaki", "miso", "tempura", "katsu", "udon", "soba", "onigiri", "yakitori", "donburi", "okonomiyaki", "gyoza", "tonkatsu", "karaage", "sukiyaki", "matcha"], ingredients: ["miso", "mirin", "sake", "dashi", "nori", "wasabi", "bonito", "sushi rice", "panko", "shiitake"] },
  { name: "Thai", title: ["pad thai", "green curry", "red curry", "tom yum", "tom kha", "larb", "satay", "massaman", "panang", "pad see ew", "som tam", "khao"], ingredients: ["fish sauce", "lemongrass", "galangal", "kaffir lime", "thai basil", "coconut milk", "palm sugar", "thai chili", "bird's eye"] },
  { name: "Chinese", title: ["stir fry", "stir-fry", "fried rice", "chow mein", "lo mein", "kung pao", "dumpling", "wonton", "mapo", "char siu", "bao", "dim sum", "sweet and sour", "general tso", "hot pot", "congee", "spring roll"], ingredients: ["soy sauce", "oyster sauce", "hoisin", "five spice", "shaoxing", "sesame oil", "bok choy", "sichuan pepper", "rice vinegar", "star anise", "doubanjiang"] },
  { name: "French", title: ["coq au vin", "ratatouille", "quiche", "crepe", "crêpe", "soufflé", "souffle", "bouillabaisse", "cassoulet", "croissant", "gratin", "beurre blanc", "béarnaise", "bearnaise", "tarte tatin", "croque", "niçoise", "nicoise", "boeuf bourguignon", "madeleine"], ingredients: ["shallot", "dijon", "tarragon", "gruyère", "gruyere", "herbes de provence", "crème fraîche", "creme fraiche", "cognac", "brie"] },
  { name: "Mediterranean", title: ["hummus", "falafel", "tabbouleh", "shakshuka", "gyro", "souvlaki", "moussaka", "tzatziki", "spanakopita", "baba ganoush", "fattoush", "kebab", "shawarma", "greek salad", "dolma"], ingredients: ["feta", "kalamata", "tahini", "chickpeas", "za'atar", "sumac", "olive oil", "pita", "bulgur", "halloumi"] },
  { name: "American", title: ["burger", "mac and cheese", "barbecue", "bbq", "meatloaf", "cornbread", "buffalo wings", "pot roast", "clam chowder", "biscuits and gravy", "sloppy joe", "pulled pork", "cobbler", "brownie", "pancakes", "chili con carne", "coleslaw"], ingredients: ["bbq sauce", "cheddar", "ranch", "cornmeal", "maple syrup", "buttermilk", "ketchup"] },
  { name: "Korean", title: ["kimchi", "bibimbap", "bulgogi", "japchae", "tteokbokki", "galbi", "korean"], ingredients: ["gochujang", "gochugaru", "kimchi", "doenjang"] },
  { name: "Vietnamese", title: ["pho", "banh mi", "bánh mì", "bun cha", "vietnamese", "goi cuon"], ingredients: ["rice paper", "nuoc cham", "vietnamese mint"] },
];
/** A cuisine named outright in the title ("Thai basil chicken") counts as strong evidence. */
const CUISINE_ADJECTIVES: Record<string, string> = {
  italian: "Italian", mexican: "Mexican", indian: "Indian", japanese: "Japanese", thai: "Thai", chinese: "Chinese",
  szechuan: "Chinese", sichuan: "Chinese", cantonese: "Chinese", french: "French", greek: "Mediterranean",
  mediterranean: "Mediterranean", lebanese: "Mediterranean", turkish: "Mediterranean", american: "American",
  southern: "American", "tex-mex": "Mexican", korean: "Korean", vietnamese: "Vietnamese",
};

const MEALS: { meal: string; words: string[] }[] = [
  { meal: "dessert", words: ["cake", "cookie", "brownie", "pie", "tart", "pudding", "ice cream", "cheesecake", "cupcake", "mousse", "tiramisu", "panna cotta", "crumble", "cobbler", "fudge", "custard", "macaron", "sorbet", "churro", "dessert", "blondie", "truffle", "meringue", "donut", "doughnut", "baklava"] },
  { meal: "breakfast", words: ["pancake", "waffle", "omelet", "omelette", "french toast", "granola", "oatmeal", "porridge", "frittata", "scrambled", "breakfast", "muffin", "smoothie bowl", "eggs benedict", "hash brown", "shakshuka", "chilaquiles", "overnight oats", "bagel", "crepe", "crêpe"] },
  { meal: "snack", words: ["dip", "hummus", "guacamole", "salsa", "chips", "popcorn", "trail mix", "energy balls", "bites", "nachos", "bruschetta", "snack", "appetizer", "deviled eggs", "spring roll"] },
  { meal: "lunch", words: ["sandwich", "wrap", "salad", "panini", "banh mi", "bánh mì", "lunch", "grain bowl", "quesadilla"] },
];
/** A main protein with no other signal usually means dinner. */
const DINNER_HINTS = ["roast", "steak", "curry", "stew", "lasagna", "casserole", "risotto", "braise", "chili", "pot pie", "dinner", "biryani", "pasta", "tacos"];

const TECHNIQUES: { tag: string; words: string[] }[] = [
  { tag: "one-pot", words: ["one-pot", "one pot", "one-pan", "one pan", "sheet pan", "sheet-pan"] },
  { tag: "slow-cooker", words: ["slow cooker", "slow-cooker", "crock pot", "crockpot"] },
  { tag: "instant-pot", words: ["instant pot", "pressure cooker", "pressure cook"] },
  { tag: "air-fryer", words: ["air fryer", "air-fryer", "air fry"] },
  { tag: "grilled", words: ["grill", "grilled", "barbecue", "bbq"] },
  { tag: "baked", words: ["bake", "baked", "oven"] },
  { tag: "no-cook", words: ["no-cook", "no cook", "no-bake", "no bake"] },
  { tag: "soup", words: ["soup", "chowder", "bisque", "broth", "pho", "ramen"] },
  { tag: "salad", words: ["salad", "slaw"] },
  { tag: "spicy", words: ["spicy", "chili", "chilli", "jalapeño", "jalapeno", "sriracha", "cayenne", "gochujang", "habanero", "chipotle"] },
];

/** Pantry staples that make poor search tags. */
const PANTRY = new Set([
  "salt", "pepper", "black pepper", "kosher salt", "sea salt", "water", "oil", "olive oil", "vegetable oil", "canola oil",
  "sugar", "flour", "all-purpose flour", "butter", "garlic", "onion", "baking soda", "baking powder", "ice", "cooking spray",
  "neutral oil", "salt and pepper", "brown sugar", "vanilla", "vanilla extract",
]);

// ---- helpers ------------------------------------------------------------------

const norm = (s: string) => s.toLowerCase().normalize("NFC");
/** Whole-word-ish match: the word must start at a word boundary (so "ham" doesn't match "shame"). */
function has(text: string, word: string): boolean {
  const i = text.indexOf(word);
  if (i < 0) return false;
  let at = i;
  while (at >= 0) {
    const before = at === 0 ? " " : text[at - 1]!;
    if (!/[a-z0-9]/.test(before)) return true;
    at = text.indexOf(word, at + 1);
  }
  return false;
}
const hasAny = (text: string, words: string[]) => words.some((w) => has(text, w));
const slug = (s: string) => norm(s).trim().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** Strip plant exceptions before looking for animal words. */
function animalText(ingredient: string): string {
  let s = norm(ingredient);
  for (const p of PLANT_EXCEPTIONS) s = s.split(p).join(" ");
  return s;
}

/** A clean ingredient name for a tag: "2 cups chopped fresh basil" -> "basil" when the parser gave a name. */
function ingredientTag(i: { raw: string; name?: string | null }): string | null {
  const name = norm(i.name ?? "").replace(/\(.*?\)/g, "").replace(/,.*$/, "").trim();
  if (!name || name.length > 30 || PANTRY.has(name)) return null;
  const words = name.split(/\s+/);
  if (words.length > 3) return null;
  return slug(name) || null;
}

// ---- main ---------------------------------------------------------------------

export function autoTag(r: TagInput): AutoTags {
  const title = norm(r.title);
  const ingredientTexts = r.ingredients.map((i) => norm(`${i.name ?? ""} ${i.raw}`));
  const allIngredients = ingredientTexts.join(" | ");
  const everything = [title, norm(r.description ?? ""), allIngredients, norm(r.steps.join(" "))].join(" | ");

  // Diet: only from absence, and only with real ingredients to judge.
  const dietary = new Set(r.dietary ?? []);
  if (r.ingredients.length > 0) {
    const animal = ingredientTexts.map(animalText);
    const meat = animal.some((t) => hasAny(t, MEAT));
    const fish = animal.some((t) => hasAny(t, FISH));
    const dairyEggHoney = animal.some((t) => hasAny(t, ANIMAL));
    const unsure = animal.some((t) => hasAny(t, AMBIGUOUS) && !hasAny(t, PLANT_QUALIFIERS));
    if (!unsure) {
      if (!meat && !fish) dietary.add("vegetarian");
      if (!meat && !fish && !dairyEggHoney) dietary.add("vegan");
      if (!meat && fish) dietary.add("pescatarian");
    }
  }
  if (dietary.has("vegan")) dietary.add("vegetarian");

  // Cuisine: the author's, else a title word, else enough signature ingredients.
  let cuisine = r.cuisine?.trim() || null;
  if (!cuisine) {
    const adjective = Object.keys(CUISINE_ADJECTIVES).find((w) => has(title, w));
    if (adjective) cuisine = CUISINE_ADJECTIVES[adjective]!;
    else {
      // The most specific title phrase wins: "green curry" (Thai) beats "curry" (Indian).
      let byTitle: { name: string; len: number } | null = null;
      for (const c of CUISINES) for (const w of c.title) if (has(title, w) && (!byTitle || w.length > byTitle.len)) byTitle = { name: c.name, len: w.length };
      if (byTitle) cuisine = byTitle.name;
      else {
        let best: { name: string; hits: number } | null = null;
        for (const c of CUISINES) {
          const hits = c.ingredients.filter((w) => has(allIngredients, w)).length;
          if (hits >= AUTO_TAG_CONFIG.cuisineIngredientHits && (!best || hits > best.hits)) best = { name: c.name, hits };
        }
        cuisine = best?.name ?? null;
      }
    }
  }

  // Meal type: the author's, else title words, else a dinner hint.
  let mealType = r.mealType?.trim() || null;
  if (!mealType) {
    mealType = MEALS.find((m) => hasAny(title, m.words))?.meal ?? (hasAny(title, DINNER_HINTS) ? "dinner" : null);
  }

  const tags: string[] = [];
  const add = (t: string | null | undefined) => {
    const s = t ? slug(t) : "";
    if (s && !tags.includes(s)) tags.push(s);
  };
  for (const t of r.tags ?? []) add(t);
  add(cuisine);
  add(mealType);
  const total = r.prepMin != null || r.cookMin != null ? (r.prepMin ?? 0) + (r.cookMin ?? 0) : null;
  if (total != null && total > 0 && total <= AUTO_TAG_CONFIG.quickMin) add("quick");
  for (const d of dietary) add(d.replace(/_/g, "-"));
  for (const tech of TECHNIQUES) if (hasAny(tech.tag === "baked" || tech.tag === "grilled" ? `${title} | ${norm(r.steps.join(" "))}` : everything, tech.words)) add(tech.tag);
  let n = 0;
  for (const i of r.ingredients) {
    if (n >= AUTO_TAG_CONFIG.maxIngredientTags) break;
    const t = ingredientTag(i);
    if (t && !tags.includes(t)) {
      tags.push(t);
      n++;
    }
  }

  return { tags, cuisine, mealType, dietary: [...dietary] };
}
