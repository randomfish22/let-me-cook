import { listHandlers } from "../../../../../api/lists";
import { getContext } from "../../../../../server/context";

type P = { params: Promise<{ id: string }> };
export const GET = async (req: Request, { params }: P) => listHandlers(getContext()).show(req, (await params).id);
export const DELETE = async (req: Request, { params }: P) => listHandlers(getContext()).remove(req, (await params).id);
