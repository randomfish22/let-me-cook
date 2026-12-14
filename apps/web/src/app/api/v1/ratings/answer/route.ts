import { ratingHandlers } from "../../../../../api/ratings";
import { getContext } from "../../../../../server/context";

export const POST = (req: Request) => ratingHandlers(getContext()).answer(req);
