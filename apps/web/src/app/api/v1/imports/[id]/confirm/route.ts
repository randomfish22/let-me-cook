import { importHandlers } from "../../../../../../api/imports";
import { getContext } from "../../../../../../server/context";

export const POST = async (req: Request, { params }: { params: Promise<{ id: string }> }) =>
  importHandlers(getContext()).confirm(req, (await params).id);
