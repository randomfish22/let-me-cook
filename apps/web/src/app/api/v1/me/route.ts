import { socialHandlers } from "../../../../api/social";
import { getContext } from "../../../../server/context";

export const PATCH = (req: Request) => socialHandlers(getContext()).updateMe(req);
