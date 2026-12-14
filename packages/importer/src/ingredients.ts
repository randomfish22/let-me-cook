import type { Ingredient } from "./types.js";

const UNICODE_FRACTIONS: Record<string, number> = { "¼": 0.25, "½": 0.5, "¾": 0.75, "⅓": 1 / 3, "⅔": 2 / 3, "⅛": 0.125 };

const UNITS: Record<string, string> = {
  cup: "cup", cups: "cup", c: "cup",
  tablespoon: "tbsp", tablespoons: "tbsp", tbsp: "tbsp", tbs: "tbsp", tbsps: "tbsp",
  teaspoon: "tsp", teaspoons: "tsp", tsp: "tsp", tsps: "tsp",
  ounce: "oz", ounces: "oz", oz: "oz",
  pound: "lb", pounds: "lb", lb: "lb", lbs: "lb",
  gram: "g", grams: "g", g: "g",
  kilogram: "kg", kilograms: "kg", kg: "kg",
  milliliter: "ml", milliliters: "ml", ml: "ml",
  liter: "l", liters: "l", l: "l",
  clove: "clove", cloves: "clove",
  can: "can", cans: "can",
  pinch: "pinch", pinches: "pinch",
  slice: "slice", slices: "slice",
  stick: "stick", sticks: "stick",
};

function parseQuantity(s: string): { qty: number; rest: string } | null {
  let t = s.trim();
  let total = 0;
  let found = false;
  for (;;) {
    const mixed = t.match(/^(\d+)\s*([¼½¾⅓⅔⅛])/);
    const frac = t.match(/^(\d+)\/(\d+)/);
    const dec = t.match(/^\d+(?:\.\d+)?/);
    const uni = t.match(/^[¼½¾⅓⅔⅛]/);
    if (mixed) {
      total += Number(mixed[1]) + UNICODE_FRACTIONS[mixed[2]!]!;
      t = t.slice(mixed[0].length);
    } else if (frac) {
      total += Number(frac[1]) / Number(frac[2]);
      t = t.slice(frac[0].length);
    } else if (dec) {
      total += Number(dec[0]);
      t = t.slice(dec[0].length);
    } else if (uni) {
      total += UNICODE_FRACTIONS[uni[0]]!;
      t = t.slice(1);
    } else break;
    found = true;
    t = t.trimStart();
    if (!/^(\d|[¼½¾⅓⅔⅛])/.test(t)) break;
  }
  return found ? { qty: Math.round(total * 1000) / 1000, rest: t } : null;
}

/** "2 cups flour, sifted" -> {quantity: 2, unit: "cup", name: "flour", note: "sifted"} (PLAN.md 4.1 step 4). */
export function parseIngredient(raw: string): Ingredient {
  const line = raw.replace(/\s+/g, " ").trim();
  let note: string | null = null;
  let body = line;

  const paren = body.match(/\(([^)]*)\)/);
  if (paren) {
    note = paren[1]!.trim() || null;
    body = body.replace(paren[0], " ").replace(/\s+/g, " ").trim();
  }
  const comma = body.indexOf(",");
  if (comma >= 0) {
    const after = body.slice(comma + 1).trim();
    note = note ? `${note}; ${after}` : after || null;
    body = body.slice(0, comma).trim();
  }

  const q = parseQuantity(body);
  if (!q) return { raw: line, quantity: null, unit: null, name: body, note };

  let rest = q.rest.replace(/^of\s+/, "");
  const word = rest.match(/^([A-Za-z]+)\.?\s*/);
  let unit: string | null = null;
  if (word && UNITS[word[1]!.toLowerCase()]) {
    unit = UNITS[word[1]!.toLowerCase()]!;
    rest = rest.slice(word[0].length).replace(/^of\s+/, "");
  }
  return { raw: line, quantity: q.qty, unit, name: rest.trim() || body, note };
}
