import { moderationHandlers } from "../../../../../api/moderation";
import { getContext } from "../../../../../server/context";

export const GET = (req: Request) => moderationHandlers(getContext()).queue(req);
