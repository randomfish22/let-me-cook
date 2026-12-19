import { authHandlers } from "../../../../../api/auth";
import { getContext } from "../../../../../server/context";

/**
 * The emailed link must point at our own site. In production it comes only from APP_URL, never
 * from the request's Host header, which a client or misconfigured proxy could set to another site.
 */
export const POST = (req: Request) => {
  const appUrl = process.env.APP_URL;
  if (!appUrl && process.env.NODE_ENV === "production") {
    return Response.json({ error: { code: "misconfigured", message: "Email sign-in isn't set up yet." } }, { status: 503 });
  }
  return authHandlers(getContext(), { baseUrl: appUrl ?? new URL(req.url).origin }).requestLink(req);
};
