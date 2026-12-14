import { withdrawHandlers } from "../../../../../api/withdraw";
import { getContext } from "../../../../../server/context";

export const DELETE = async (req: Request, { params }: { params: Promise<{ recipeId: string }> }) =>
  withdrawHandlers(getContext()).remove(req, (await params).recipeId);
