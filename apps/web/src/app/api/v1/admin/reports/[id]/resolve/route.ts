import { moderationHandlers } from "../../../../../../../api/moderation";
import { getContext } from "../../../../../../../server/context";

export const POST = async (req: Request, { params }: { params: Promise<{ id: string }> }) =>
  moderationHandlers(getContext()).resolve(req, (await params).id);
