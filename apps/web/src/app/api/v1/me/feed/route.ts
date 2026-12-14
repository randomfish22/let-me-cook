import { socialHandlers } from "../../../../../api/social";
import { getContext } from "../../../../../server/context";

export const GET = (req: Request) => socialHandlers(getContext()).feed(req);
