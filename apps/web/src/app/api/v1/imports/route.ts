import { importHandlers } from "../../../../api/imports";
import { getContext } from "../../../../server/context";

export const POST = (req: Request) => importHandlers(getContext()).create(req);
