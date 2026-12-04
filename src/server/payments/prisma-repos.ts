import { Prisma, type Currency, type PrismaClient } from "@prisma/client";
import { createInvoiceRepo } from "@/server/invoices/prisma-repos";
import { lockInvoice } from "@/server/invoices/prisma-repos";
import { deriveInvoiceStatus } from "@/server/invoices/service";
import type { AuditEntry } from "@/server/ports";
import type {
  PaymentListQuery,
  PaymentRecord,
  PaymentRepo,
  PaymentTotalsQuery,
  PaymentTotalsRow,
  RecordPaymentResult,
  VoidPaymentResult,
} from "./ports";

const paymentInclude = {
  invoice: { select: { number: true, clientId: true, client: { select: { name: true } } } },
} satisfies Prisma.PaymentInclude;

type PaymentRow = Prisma.PaymentGetPayload<{ include: typeof paymentInclude }>;

function toRecord(row: PaymentRow): PaymentRecord {
  return {
    id: row.id,
    companyId: row.companyId,
    invoiceId: row.invoiceId,
    invoiceNumber: row.invoice.number,
    clientId: row.invoice.clientId,
    clientName: row.invoice.client.name,
    amountMinor: row.amountMinor,
    currency: row.currency,
    exchangeRateScaled: row.exchangeRateScaled,
    appliedMinor: row.appliedMinor,
    method: row.method,
    paidAt: row.paidAt,
    reference: row.reference,
    notes: row.notes,
    recordedById: row.recordedById,
    voidedAt: row.voidedAt,
    createdAt: row.createdAt,
  };
}

async function writeAudit(tx: Prisma.TransactionClient, entry: AuditEntry): Promise<void> {
  await tx.auditLog.create({
    data: {
      companyId: entry.companyId,
      actorId: entry.actorId,
      actorRole: entry.actorRole,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId,
      ...(entry.before === undefined ? {} : { before: entry.before as Prisma.InputJsonValue }),
      ...(entry.after === undefined ? {} : { after: entry.after as Prisma.InputJsonValue }),
      ip: entry.ip,
      userAgent: entry.userAgent,
    },
  });
}

async function activePaid(tx: Prisma.TransactionClient, companyId: string, invoiceId: string): Promise<bigint> {
  const sum = await tx.payment.aggregate({
    where: { invoiceId, companyId, voidedAt: null },
    _sum: { appliedMinor: true },
  });
  return sum._sum.appliedMinor ?? 0n;
}

function listWhere(companyId: string, query: PaymentListQuery): Prisma.PaymentWhereInput {
  const conditions: Prisma.PaymentWhereInput[] = [];
  if (query.invoiceId !== null) conditions.push({ invoiceId: query.invoiceId });
  if (query.clientId !== null) conditions.push({ invoice: { clientId: query.clientId } });
  if (query.from !== null) conditions.push({ paidAt: { gte: query.from } });
  if (query.to !== null) conditions.push({ paidAt: { lte: query.to } });
  if (!query.includeVoided) conditions.push({ voidedAt: null });
  return { companyId, AND: conditions };
}

interface RawTotals {
  clientId: string;
  clientName: string;
  currency: Currency;
  amountMinor: bigint;
}

export function createPaymentRepo(prisma: PrismaClient): PaymentRepo {
  const invoices = createInvoiceRepo(prisma);

  return {
    async list(companyId, query) {
      const where = listWhere(companyId, query);
      const [rows, total] = await prisma.$transaction([
        prisma.payment.findMany({
          where,
          include: paymentInclude,
          orderBy: [{ paidAt: "desc" }, { id: "desc" }],
          take: query.limit,
          skip: query.offset,
        }),
        prisma.payment.count({ where }),
      ]);
      return { items: rows.map(toRecord), total };
    },

    async find(companyId, id) {
      const row = await prisma.payment.findFirst({ where: { id, companyId }, include: paymentInclude });
      return row === null ? null : toRecord(row);
    },

    async record(companyId, invoiceId, input, audit): Promise<RecordPaymentResult> {
      const outcome = await prisma.$transaction(
        async (tx): Promise<{ ok: true; paymentId: string } | Exclude<RecordPaymentResult, { ok: true }>> => {
          const status = await lockInvoice(tx, companyId, invoiceId);
          if (status === null) return { ok: false, reason: "NOT_FOUND" };
          if (status !== "SENT" && status !== "PARTIAL" && status !== "PAID") return { ok: false, reason: "NOT_PAYABLE", status };

          // Read after the lock: payments committed by a parallel request are visible now.
          const invoice = await tx.invoice.findFirstOrThrow({ where: { id: invoiceId, companyId }, select: { totalMinor: true } });
          const paid = await activePaid(tx, companyId, invoiceId);
          const remaining = invoice.totalMinor - paid;
          if (input.appliedMinor > remaining) return { ok: false, reason: "OVERPAYMENT", remainingMinor: remaining };

          const created = await tx.payment.create({
            data: {
              companyId,
              invoiceId,
              amountMinor: input.amountMinor,
              currency: input.currency,
              exchangeRateScaled: input.exchangeRateScaled,
              appliedMinor: input.appliedMinor,
              method: input.method,
              paidAt: input.paidAt,
              reference: input.reference,
              notes: input.notes,
              recordedById: input.recordedById,
            },
            select: { id: true },
          });
          await tx.invoice.updateMany({
            where: { id: invoiceId, companyId },
            data: { status: deriveInvoiceStatus(invoice.totalMinor, paid + input.appliedMinor) },
          });
          await writeAudit(tx, { ...audit, entityId: created.id });
          return { ok: true, paymentId: created.id };
        },
      );
      if (!outcome.ok) return outcome;

      const [payment, invoice] = await Promise.all([
        prisma.payment.findFirstOrThrow({ where: { id: outcome.paymentId, companyId }, include: paymentInclude }),
        invoices.find(companyId, invoiceId),
      ]);
      if (invoice === null) return { ok: false, reason: "NOT_FOUND" };
      return { ok: true, payment: toRecord(payment), invoice };
    },

    async voidPayment(companyId, id, change, audit): Promise<VoidPaymentResult> {
      const outcome = await prisma.$transaction(
        async (tx): Promise<{ ok: true; invoiceId: string; previousInvoiceStatus: NonNullable<Awaited<ReturnType<typeof lockInvoice>>> } | { ok: false; reason: "NOT_FOUND" | "ALREADY_VOID" }> => {
          const payment = await tx.payment.findFirst({ where: { id, companyId }, select: { invoiceId: true } });
          if (payment === null) return { ok: false, reason: "NOT_FOUND" };

          // Same lock order as record(): invoice first, then its payments.
          const status = await lockInvoice(tx, companyId, payment.invoiceId);
          if (status === null) return { ok: false, reason: "NOT_FOUND" };

          const claimed = await tx.payment.updateMany({ where: { id, companyId, voidedAt: null }, data: { voidedAt: change.at } });
          if (claimed.count === 0) return { ok: false, reason: "ALREADY_VOID" };

          // A VOID invoice keeps its status; any other invoice is re-derived from the remaining active payments.
          if (status !== "VOID") {
            const invoice = await tx.invoice.findFirstOrThrow({ where: { id: payment.invoiceId, companyId }, select: { totalMinor: true } });
            const paid = await activePaid(tx, companyId, payment.invoiceId);
            await tx.invoice.updateMany({
              where: { id: payment.invoiceId, companyId },
              data: { status: deriveInvoiceStatus(invoice.totalMinor, paid) },
            });
          }
          await writeAudit(tx, { ...audit, entityId: id });
          return { ok: true, invoiceId: payment.invoiceId, previousInvoiceStatus: status };
        },
      );
      if (!outcome.ok) return outcome;

      const [payment, invoice] = await Promise.all([
        prisma.payment.findFirstOrThrow({ where: { id, companyId }, include: paymentInclude }),
        invoices.find(companyId, outcome.invoiceId),
      ]);
      if (invoice === null) return { ok: false, reason: "NOT_FOUND" };
      return { ok: true, payment: toRecord(payment), invoice, previousInvoiceStatus: outcome.previousInvoiceStatus };
    },

    async totals(companyId, query: PaymentTotalsQuery) {
      const clientFilter = query.clientId === null ? Prisma.empty : Prisma.sql`AND i."clientId" = ${query.clientId}`;

      const received = await prisma.$queryRaw<RawTotals[]>(Prisma.sql`
        SELECT i."clientId" AS "clientId", c."name" AS "clientName", i."currency"::text AS "currency",
               COALESCE(SUM(p."appliedMinor"), 0)::bigint AS "amountMinor"
        FROM "Payment" p
        JOIN "Invoice" i ON i."id" = p."invoiceId"
        JOIN "Client" c ON c."id" = i."clientId"
        WHERE p."companyId" = ${companyId}
          AND p."voidedAt" IS NULL
          AND p."paidAt" >= ${query.from}
          AND p."paidAt" <= ${query.to}
          ${clientFilter}
        GROUP BY i."clientId", c."name", i."currency"
      `);

      const pending = await prisma.$queryRaw<RawTotals[]>(Prisma.sql`
        SELECT i."clientId" AS "clientId", c."name" AS "clientName", i."currency"::text AS "currency",
               COALESCE(SUM(i."totalMinor" - COALESCE((
                 SELECT SUM(p."appliedMinor") FROM "Payment" p
                 WHERE p."invoiceId" = i."id" AND p."voidedAt" IS NULL
               ), 0)), 0)::bigint AS "amountMinor"
        FROM "Invoice" i
        JOIN "Client" c ON c."id" = i."clientId"
        WHERE i."companyId" = ${companyId}
          AND i."status" IN ('SENT', 'PARTIAL')
          AND i."issueDate" >= ${query.from}
          AND i."issueDate" <= ${query.to}
          ${clientFilter}
        GROUP BY i."clientId", c."name", i."currency"
      `);

      const merged = new Map<string, PaymentTotalsRow>();
      const rowFor = (raw: RawTotals): PaymentTotalsRow => {
        const key = `${raw.clientId}:${raw.currency}`;
        const existing = merged.get(key);
        if (existing !== undefined) return existing;
        const created: PaymentTotalsRow = {
          clientId: raw.clientId,
          clientName: raw.clientName,
          currency: raw.currency,
          receivedMinor: 0n,
          pendingMinor: 0n,
        };
        merged.set(key, created);
        return created;
      };
      for (const raw of received) rowFor(raw).receivedMinor = raw.amountMinor;
      for (const raw of pending) rowFor(raw).pendingMinor = raw.amountMinor;
      return [...merged.values()];
    },
  };
}