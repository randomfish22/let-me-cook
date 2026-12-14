import { recipeHandlers } from "../../../../api/recipes";
import { getContext } from "../../../../server/context";

export const GET = (req: Request) => recipeHandlers(getContext()).list(req);
export const POST = (req: Request) => recipeHandlers(getContext()).create(req);
