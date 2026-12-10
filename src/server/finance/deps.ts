import { prisma } from "@/lib/prisma";
import { createInvoicePdfPartyRepo } from "@/server/invoices/pdf-parties";
import { createInvoiceRepo } from "@/server/invoices/prisma-repos";
import { getOrdersDeps } from "@/server/orders/deps";
import { createPaymentRepo } from "@/server/payments/prisma-repos";
import type { FinanceDeps } from "./ports";

let cached: FinanceDeps | undefined;

/** Reuses the orders composition root and adds the invoice, payment and PDF-party repos. */
export function getFinanceDeps(): FinanceDeps {
  if (cached !== undefined) return cached;
  const base = getOrdersDeps();
  cached = {
    ...base,
    get appUrl() {
      return base.appUrl;
    },
    invoices: createInvoiceRepo(prisma),
    payments: createPaymentRepo(prisma),
    pdfParties: createInvoicePdfPartyRepo(prisma),
  };
  return cached;
}
