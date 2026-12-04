import { prisma } from "@/lib/prisma";
import { createInvoiceRepo } from "@/server/invoices/prisma-repos";
import { getOrdersDeps } from "@/server/orders/deps";
import type { PaymentsDeps } from "./ports";
import { createPaymentRepo } from "./prisma-repos";

let cached: PaymentsDeps | undefined;

/** Reuses everything of the orders composition root and adds the invoice and payment repos. */
export function getPaymentsDeps(): PaymentsDeps {
  if (cached !== undefined) return cached;
  const base = getOrdersDeps();
  cached = {
    sessions: base.sessions,
    users: base.users,
    engine: base.engine,
    now: base.now,
    get appUrl() {
      return base.appUrl;
    },
    clients: base.clients,
    vehicleKinds: base.vehicleKinds,
    vehicles: base.vehicles,
    drivers: base.drivers,
    documents: base.documents,
    plans: base.plans,
    audit: base.audit,
    cargo: base.cargo,
    documentControl: base.documentControl,
    orders: base.orders,
    imports: base.imports,
    invoices: createInvoiceRepo(prisma),
    payments: createPaymentRepo(prisma),
  };
  return cached;
}