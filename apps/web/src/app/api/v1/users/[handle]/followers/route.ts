import { socialHandlers } from "../../../../../../api/social";
import { getContext } from "../../../../../../server/context";

export const GET = async (req: Request, { params }: { params: Promise<{ handle: string }> }) =>
  socialHandlers(getContext()).connections(req, (await params).handle, "followers");
