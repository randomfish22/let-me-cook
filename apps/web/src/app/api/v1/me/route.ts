import { socialHandlers } from "../../../../api/social";
import { getContext } from "../../../../server/context";

export const PATCH = (req: Request) => socialHandlers(getContext()).updateMe(req);
export const GET = (req: Request) => socialHandlers(getContext()).me(req);
