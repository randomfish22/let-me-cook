import { photoHandlers } from "../../../../api/photos";
import { getContext } from "../../../../server/context";

export const POST = (req: Request) => photoHandlers(getContext()).upload(req);
