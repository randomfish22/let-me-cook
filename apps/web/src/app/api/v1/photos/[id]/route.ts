import { photoHandlers } from "../../../../../api/photos";
import { getContext } from "../../../../../server/context";

export const GET = async (req: Request, { params }: { params: Promise<{ id: string }> }) =>
  photoHandlers(getContext()).show(req, (await params).id);
