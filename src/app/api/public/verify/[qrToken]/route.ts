import { prisma } from "@/lib/prisma";
import { handlePublicVerify } from "@/server/documents/handlers";
import { createDocumentFileRepo } from "@/server/documents/prisma-repos";

export const runtime = "nodejs";

/** Public on purpose: no session, and the handler only ever returns type, number, validity and company name. */
export const GET = async (request: Request, context: { params: Promise<{ qrToken: string }> }): Promise<Response> =>
  handlePublicVerify(request, { files: createDocumentFileRepo(prisma), now: () => new Date() }, (await context.params).qrToken);
