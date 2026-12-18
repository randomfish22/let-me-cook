import { discoverHandlers } from "../../../../../api/discover";
import { errorResponse } from "../../../../../api/http";
import { getContext } from "../../../../../server/context";

export const GET = async (req: Request, { params }: { params: Promise<{ kind: string }> }) => {
  const h = discoverHandlers(getContext());
  switch ((await params).kind) {
    case "trending": return h.trending(req);
    case "friends": return h.friends(req);
    case "for-you": return h.forYou(req);
    default: return errorResponse(404, "not_found", "Unknown discovery feed");
  }
};
