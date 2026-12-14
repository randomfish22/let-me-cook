import { discoverHandlers } from "../../../../../../api/discover";
import { getContext } from "../../../../../../server/context";

export const GET = async (req: Request, { params }: { params: Promise<{ recipeId: string }> }) =>
  discoverHandlers(getContext()).similar(req, (await params).recipeId);
