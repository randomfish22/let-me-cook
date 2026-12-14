import { ratingHandlers } from "../../../../../../api/ratings";
import { getContext } from "../../../../../../server/context";

export const POST = async (req: Request, { params }: { params: Promise<{ recipeId: string }> }) =>
  ratingHandlers(getContext()).rerank(req, (await params).recipeId);
