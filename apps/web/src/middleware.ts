import { NextResponse, type NextRequest } from "next/server";
import { isCrossSiteWrite } from "./server/origin";

/** Refuse API writes that a browser reports as coming from another site (see server/origin.ts). */
export function middleware(req: NextRequest) {
  if (isCrossSiteWrite(req.method, req.url, req.headers, process.env.APP_URL)) {
    return NextResponse.json({ error: { code: "forbidden", message: "Cross-site requests aren't allowed" } }, { status: 403 });
  }
  return NextResponse.next();
}

// Auth.js has its own CSRF token on /api/auth; the cron route sends no Origin.
export const config = { matcher: ["/api/v1/:path*"] };
