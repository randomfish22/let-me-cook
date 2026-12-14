import { listHandlers } from "../../../../../../api/lists";
import { getContext } from "../../../../../../server/context";

export const POST = async (req: Request, { params }: { params: Promise<{ id: string }> }) =>
  listHandlers(getContext()).addItem(req, (await params).id);
