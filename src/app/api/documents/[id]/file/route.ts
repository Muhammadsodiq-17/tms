import { getDocumentsDeps } from "@/server/documents/deps";
import { handleDownloadDocument } from "@/server/documents/handlers";

export const runtime = "nodejs";

export const GET = async (request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> =>
  handleDownloadDocument(request, getDocumentsDeps(), (await context.params).id);
