import { claimHandlers } from "../../../../../../api/claims";
import { getContext } from "../../../../../../server/context";

export const POST = async (req: Request, { params }: { params: Promise<{ id: string }> }) =>
  claimHandlers(getContext()).bulkImport(req, (await params).id);
