import { getDocumentsDeps } from "@/server/documents/deps";
import { handleListDocuments, handleUploadDocument } from "@/server/documents/handlers";

export const runtime = "nodejs";

export const GET = (request: Request): Promise<Response> => handleListDocuments(request, getDocumentsDeps());
export const POST = (request: Request): Promise<Response> => handleUploadDocument(request, getDocumentsDeps());
