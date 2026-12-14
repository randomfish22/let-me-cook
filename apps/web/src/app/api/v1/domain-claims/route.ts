import { claimHandlers } from "../../../../api/claims";
import { getContext } from "../../../../server/context";

export const POST = (req: Request) => claimHandlers(getContext()).create(req);
