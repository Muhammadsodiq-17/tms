import type { InvoicePdfPartyRepo } from "@/server/invoices/pdf-parties";
import type { PaymentsDeps } from "@/server/payments/ports";

/** Everything the invoice and payment routes need: orders, invoices, payments and the PDF parties. */
export interface FinanceDeps extends PaymentsDeps {
  readonly pdfParties: InvoicePdfPartyRepo;
}
