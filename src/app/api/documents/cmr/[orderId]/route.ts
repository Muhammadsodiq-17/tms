import { getDocumentsDeps } from "@/server/documents/deps";
import { handleOrderPdf } from "@/server/documents/handlers";

export const runtime = "nodejs";

export const GET = async (request: Request, context: { params: Promise<{ orderId: string }> }): Promise<Response> =>
  handleOrderPdf(request, getDocumentsDeps(), (await context.params).orderId, "cmr");
