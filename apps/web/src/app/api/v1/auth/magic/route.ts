import { authHandlers } from "../../../../../api/auth";
import { getContext } from "../../../../../server/context";

export const POST = (req: Request) =>
  authHandlers(getContext(), { baseUrl: process.env.APP_URL ?? new URL(req.url).origin }).requestLink(req);
