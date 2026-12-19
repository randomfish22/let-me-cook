import { vi } from "vitest";

/**
 * End-to-end harness: the browser's api() client (src/lib/api.ts) talks to the real
 * Next route modules under src/app/api/v1, which use the real handlers and a real
 * (in-memory) Postgres with every migration applied. Only the network hop and the
 * Auth.js cookie are replaced: fetch is routed in-process, and the signed-in cook is
 * sent as the x-dev-user header that non-production builds accept when ALLOW_DEV_USER=1.
 */
process.env.ALLOW_DEV_USER = "1";

declare global {
  interface ImportMeta {
    /** Vite/Vitest: lazy imports for every file matching a glob. */
    glob<T>(pattern: string): Record<string, () => Promise<T>>;
  }
}

type Handler = (req: Request, ctx: { params: Promise<Record<string, string>> }) => Promise<Response>;
type RouteModule = Partial<Record<"GET" | "POST" | "PUT" | "PATCH" | "DELETE", Handler>>;

const modules = import.meta.glob<RouteModule>("../../src/app/api/v1/**/route.ts");

interface Route { pattern: string[]; load: () => Promise<RouteModule>; dynamic: number }
const routes: Route[] = Object.entries(modules)
  .map(([file, load]) => {
    const pattern = file.replace(/^.*\/api\/v1\//, "").replace(/\/?route\.ts$/, "").split("/").filter(Boolean);
    return { pattern, load, dynamic: pattern.filter((p) => p.startsWith("[")).length };
  })
  // Static segments win over dynamic ones, as in Next.
  .sort((a, b) => a.dynamic - b.dynamic);

function match(path: string): { route: Route; params: Record<string, string> } | null {
  const parts = path.split("/").filter(Boolean);
  for (const route of routes) {
    if (route.pattern.length !== parts.length) continue;
    const params: Record<string, string> = {};
    if (route.pattern.every((p, i) => (p.startsWith("[") ? ((params[p.slice(1, -1)] = decodeURIComponent(parts[i]!)), true) : p === parts[i]))) {
      return { route, params };
    }
  }
  return null;
}

/** Send one request through the matching route module, as Next would. */
export async function dispatch(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname.replace(/^\/api\/v1/, "");
  const hit = match(path);
  if (!hit) return Response.json({ error: { code: "not_found", message: `No route for ${path}` } }, { status: 404 });
  const mod = await hit.route.load();
  const fn = mod[req.method as keyof RouteModule];
  if (!fn) return new Response(null, { status: 405 });
  return fn(req, { params: Promise.resolve(hit.params) });
}

/** Make every api() call act as this cook (null = signed out) until the next call. */
export function signIn(userId: string | null) {
  vi.stubGlobal("location", { assign: vi.fn(), pathname: "/", search: "" });
  vi.stubGlobal("fetch", async (input: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    if (userId) headers.set("x-dev-user", userId);
    const body = init.method && init.method !== "GET" && init.body !== undefined ? init.body : undefined;
    return dispatch(new Request(new URL(input, "http://localhost"), { method: init.method ?? "GET", headers, body }));
  });
}
