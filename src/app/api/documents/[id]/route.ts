import { getDocumentsDeps } from "@/server/documents/deps";
import { handleDeleteDocument, handleGetDocument, handleUpdateDocument } from "@/server/documents/handlers";

export const runtime = "nodejs";

interface Context {
  params: Promise<{ id: string }>;
}

export const GET = async (request: Request, context: Context): Promise<Response> =>
  handleGetDocument(request, getDocumentsDeps(), (await context.params).id);
export const PATCH = async (request: Request, context: Context): Promise<Response> =>
  handleUpdateDocument(request, getDocumentsDeps(), (await context.params).id);
export const DELETE = async (request: Request, context: Context): Promise<Response> =>
  handleDeleteDocument(request, getDocumentsDeps(), (await context.params).id);
