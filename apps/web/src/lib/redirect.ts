import { redirect } from "next/navigation";
type Params = Promise<Record<string, string | string[] | undefined>>;
/** Sends an old address to its new home, keeping the query string. */
export function moved(to: string, extra: Record<string, string> = {}) {
  return async function Moved({ searchParams }: { searchParams: Params }) {
    const p = new URLSearchParams(extra);
    for (const [k, v] of Object.entries(await searchParams))
      if (typeof v === "string") p.set(k, v);
    redirect(to + (p.size ? "?" + p : ""));
  };
}
