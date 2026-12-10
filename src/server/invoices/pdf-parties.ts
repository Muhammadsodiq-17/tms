import type { PrismaClient } from "@prisma/client";
import type { PdfCompany } from "@/server/documents/ports";
import type { InvoicePdfData } from "./pdf";

/** The two parties printed on an invoice PDF, read in one place so the handlers stay free of Prisma. */
export interface InvoicePdfParties {
  company: PdfCompany;
  client: InvoicePdfData["client"];
}

export interface InvoicePdfPartyRepo {
  /** Null when the company or the client of this company does not exist. */
  load(companyId: string, clientId: string): Promise<InvoicePdfParties | null>;
}

export function createInvoicePdfPartyRepo(prisma: PrismaClient): InvoicePdfPartyRepo {
  return {
    async load(companyId, clientId) {
      const [company, client] = await Promise.all([
        prisma.company.findFirst({
          where: { id: companyId },
          select: { name: true, legalName: true, tin: true, address: true, city: true, phone: true, timezone: true },
        }),
        prisma.client.findFirst({
          where: { id: clientId, companyId },
          select: { name: true, legalName: true, tin: true, address: true, city: true },
        }),
      ]);
      return company === null || client === null ? null : { company, client };
    },
  };
}
