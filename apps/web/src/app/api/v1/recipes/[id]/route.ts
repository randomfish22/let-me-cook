import { recipeHandlers } from "../../../../../api/recipes";
import { getContext } from "../../../../../server/context";

export const GET = async (req: Request, { params }: { params: Promise<{ id: string }> }) =>
  recipeHandlers(getContext()).detail(req, (await params).id);

export const PATCH = async (req: Request, { params }: { params: Promise<{ id: string }> }) =>
  recipeHandlers(getContext()).update(req, (await params).id);
