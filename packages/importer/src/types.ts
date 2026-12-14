export interface Ingredient {
  raw: string;
  quantity: number | null;
  unit: string | null;
  name: string;
  note: string | null;
}

export interface ParsedRecipe {
  title: string;
  description: string | null;
  servings: number | null;
  prepMin: number | null;
  cookMin: number | null;
  cuisine: string | null;
  ingredients: Ingredient[];
  /** Raw source steps. The pipeline rewrites these in our own words before saving. */
  steps: string[];
  sourceUrl: string;
  sourceSite: string;
  /** Always false: we never store images (PLAN.md 4.2). */
  hasImages: false;
  /** json-ld means high confidence; llm means the UI should ask for review. */
  method: "json-ld" | "llm";
  lowConfidence: boolean;
}
