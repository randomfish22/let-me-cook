import { listHandlers } from "../../../../api/lists";
import { getContext } from "../../../../server/context";

export const GET = (req: Request) => listHandlers(getContext()).index(req);
export const POST = (req: Request) => listHandlers(getContext()).create(req);
