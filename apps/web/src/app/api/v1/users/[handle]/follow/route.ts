import { socialHandlers } from "../../../../../../api/social";
import { getContext } from "../../../../../../server/context";

type P = { params: Promise<{ handle: string }> };
export const POST = async (req: Request, { params }: P) => socialHandlers(getContext()).follow(req, (await params).handle);
export const DELETE = async (req: Request, { params }: P) => socialHandlers(getContext()).unfollow(req, (await params).handle);
