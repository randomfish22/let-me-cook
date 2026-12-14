import { listHandlers } from "../../../../../../../api/lists";
import { getContext } from "../../../../../../../server/context";

export const DELETE = async (req: Request, { params }: { params: Promise<{ id: string; recipeId: string }> }) => {
  const p = await params;
  return listHandlers(getContext()).removeItem(req, p.id, p.recipeId);
};
