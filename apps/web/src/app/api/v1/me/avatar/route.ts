import { photoHandlers } from "../../../../../api/photos";
import { getContext } from "../../../../../server/context";

export const PUT = (req: Request) => photoHandlers(getContext()).putAvatar(req);
export const DELETE = (req: Request) => photoHandlers(getContext()).deleteAvatar(req);
