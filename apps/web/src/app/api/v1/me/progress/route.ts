import { progressHandlers } from "../../../../../api/progress";
import { getContext } from "../../../../../server/context";

export const GET = (req: Request) => progressHandlers(getContext()).me(req);
