import { moderationHandlers } from "../../../../../api/moderation";
import { getContext } from "../../../../../server/context";

export const POST = (req: Request) => moderationHandlers(getContext()).blockDomain(req);
