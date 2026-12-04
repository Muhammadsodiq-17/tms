import { Prisma, type InvoiceStatus, type PrismaClient } from "@prisma/client";
import { RATE_SCALE } from "@/lib/money";
import type { AuditEntry } from "@/server/ports";
import { reserveInvoiceNumber } from "./numbering";
import type {
  DraftWriteResult,
  InvoiceContent,
  InvoiceListQuery,
  InvoiceRecord,
  InvoiceRepo,
  InvoiceSummary,
  NewInvoiceItem,
  VoidResult,
} from "./ports";

const summaryInclude = {
  client: { select: { name: true } },
  payments: { where: { voidedAt: null }, select: { appliedMinor: true } },
} satisfies Prisma.InvoiceInclude;

const detailInclude = {
  ...summaryInclude,
  items: { orderBy: [{ sortOrder: "asc" }, { id: "asc" }] },
} satisfies Prisma.InvoiceInclude;

type SummaryRow = Prisma.InvoiceGetPayload<{ include: typeof summaryInclude }>;
type DetailRow = Prisma.InvoiceGetPayload<{ include: typeof detailInclude }>;

function toSummary(row: SummaryRow): InvoiceSummary {
  return {
    id: row.id,
    companyId: row.companyId,
    number: row.number,
    clientId: row.clientId,
    clientName: row.client.name,
    status: row.status,
    currency: row.currency,
    exchangeRateScaled: row.exchangeRateScaled,
    issueDate: row.issueDate,
    dueDate: row.dueDate,
    subtotalMinor: row.subtotalMinor,
    taxRateBps: row.taxRateBps,
    taxMinor: row.taxMinor,
    totalMinor: row.totalMinor,
    paidMinor: row.payments.reduce((sum, payment) => sum + payment.appliedMinor, 0n),
    notes: row.notes,
    sentAt: row.sentAt,
    voidedAt: row.voidedAt,
    createdAt: row.createdAt,
  };
}

const toRecord = (row: DetailRow): InvoiceRecord => ({
  ...toSummary(row),
  items: row.items.map((item) => ({
    id: item.id,
    orderId: item.orderId,
    description: item.description,
    quantity: item.quantity,
    unitPriceMinor: item.unitPriceMinor,
    totalMinor: item.totalMinor,
    sortOrder: item.sortOrder,
  })),
});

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

async function load(tx: Prisma.TransactionClient, companyId: string, id: string): Promise<InvoiceRecord> {
  const row = await tx.invoice.findFirstOrThrow({ where: { id, companyId }, include: detailInclude });
  return toRecord(row);
}

/**
 * SELECT ... FOR UPDATE on the invoice row; returns its status, or null when it does not exist in this
 * company. Void and every payment write take this lock first, so "no active payments" and "amount fits
 * the remaining balance" are checked against a stable invoice (each later statement of a READ COMMITTED
 * transaction sees what the lock holder committed).
 */
export async function lockInvoice(tx: Prisma.TransactionClient, companyId: string, id: string): Promise<InvoiceStatus | null> {
  const rows = await tx.$queryRaw<Array<{ status: InvoiceStatus }>>(
    Prisma.sql`SELECT "status" FROM "Invoice" WHERE "id" = ${id} AND "companyId" = ${companyId} FOR UPDATE`,
  );
  return rows[0]?.status ?? null;
}

const scalarsOf = (content: InvoiceContent) => ({
  clientId: content.clientId,
  currency: content.currency,
  exchangeRateScaled: content.exchangeRateScaled,
  issueDate: content.issueDate,
  dueDate: content.dueDate,
  subtotalMinor: content.subtotalMinor,
  taxRateBps: content.taxRateBps,
  taxMinor: content.taxMinor,
  totalMinor: content.totalMinor,
  notes: content.notes,
});

const itemRows = (companyId: string, invoiceId: string, items: readonly NewInvoiceItem[]) =>
  items.map((item) => ({
    companyId,
    invoiceId,
    orderId: item.orderId,
    description: item.description,
    quantity: item.quantity,
    unitPriceMinor: item.unitPriceMinor,
    totalMinor: item.totalMinor,
    sortOrder: item.sortOrder,
  }));

function listWhere(companyId: string, query: InvoiceListQuery): Prisma.InvoiceWhereInput {
  const conditions: Prisma.InvoiceWhereInput[] = [];
  if (query.status !== null) conditions.push({ status: query.status });
  if (query.clientId !== null) conditions.push({ clientId: query.clientId });
  if (query.from !== null) conditions.push({ issueDate: { gte: query.from } });
  if (query.to !== null) conditions.push({ issueDate: { lte: query.to } });
  if (query.overdueOnly) conditions.push({ status: { in: ["SENT", "PARTIAL"] }, dueDate: { lt: query.now } });
  if (query.q !== null) {
    conditions.push({
      OR: [
        { number: { contains: query.q, mode: "insensitive" } },
        { client: { name: { contains: query.q, mode: "insensitive" } } },
      ],
    });
  }
  return { companyId, AND: conditions };
}

export function createInvoiceRepo(prisma: PrismaClient): InvoiceRepo {
  return {
    async list(companyId, query) {
      const where = listWhere(companyId, query);
      const [rows, total] = await prisma.$transaction([
        prisma.invoice.findMany({
          where,
          include: summaryInclude,
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: query.limit,
          skip: query.offset,
        }),
        prisma.invoice.count({ where }),
      ]);
      return { items: rows.map(toSummary), total };
    },

    async find(companyId, id) {
      const row = await prisma.invoice.findFirst({ where: { id, companyId }, include: detailInclude });
      return row === null ? null : toRecord(row);
    },

    create(companyId, content, year, audit) {
      return prisma.$transaction(async (tx) => {
        const number = await reserveInvoiceNumber(tx, companyId, year);
        const created = await tx.invoice.create({
          data: {
            companyId,
            number,
            ...scalarsOf(content),
            items: {
              create: content.items.map((item) => ({
                companyId,
                orderId: item.orderId,
                description: item.description,
                quantity: item.quantity,
                unitPriceMinor: item.unitPriceMinor,
                totalMinor: item.totalMinor,
                sortOrder: item.sortOrder,
              })),
            },
          },
          select: { id: true },
        });
        await writeAudit(tx, { ...audit, entityId: created.id });
        return load(tx, companyId, created.id);
      });
    },

    updateDraft(companyId, id, content, audit): Promise<DraftWriteResult> {
      return prisma.$transaction(async (tx) => {
        // The conditional UPDATE locks the row until commit, so a parallel send waits and then sees the new state.
        const claimed = await tx.invoice.updateMany({ where: { id, companyId, status: "DRAFT" }, data: scalarsOf(content) });
        if (claimed.count === 0) {
          const exists = await tx.invoice.findFirst({ where: { id, companyId }, select: { id: true } });
          return { ok: false, reason: exists === null ? "NOT_FOUND" : "NOT_DRAFT" };
        }
        await tx.invoiceItem.deleteMany({ where: { invoiceId: id, companyId } });
        await tx.invoiceItem.createMany({ data: itemRows(companyId, id, content.items) });
        await writeAudit(tx, { ...audit, entityId: id });
        return { ok: true, invoice: await load(tx, companyId, id) };
      });
    },

    markSent(companyId, id, change, audit): Promise<DraftWriteResult> {
      return prisma.$transaction(async (tx) => {
        const claimed = await tx.invoice.updateMany({
          where: { id, companyId, status: "DRAFT" },
          data: { status: "SENT", sentAt: change.sentAt, exchangeRateScaled: change.exchangeRateScaled },
        });
        if (claimed.count === 0) {
          const exists = await tx.invoice.findFirst({ where: { id, companyId }, select: { id: true } });
          return { ok: false, reason: exists === null ? "NOT_FOUND" : "NOT_DRAFT" };
        }
        await writeAudit(tx, { ...audit, entityId: id });
        return { ok: true, invoice: await load(tx, companyId, id) };
      });
    },

    voidInvoice(companyId, id, at, audit): Promise<VoidResult> {
      return prisma.$transaction(async (tx) => {
        const status = await lockInvoice(tx, companyId, id);
        if (status === null) return { ok: false, reason: "NOT_FOUND" };
        if (status !== "DRAFT" && status !== "SENT" && status !== "PARTIAL") return { ok: false, reason: "NOT_VOIDABLE" };
        const active = await tx.payment.count({ where: { invoiceId: id, companyId, voidedAt: null } });
        if (active > 0) return { ok: false, reason: "HAS_PAYMENTS" };
        await tx.invoice.updateMany({ where: { id, companyId }, data: { status: "VOID", voidedAt: at } });
        await writeAudit(tx, { ...audit, entityId: id });
        return { ok: true, invoice: await load(tx, companyId, id) };
      });
    },

    async orderIdsOnActiveInvoices(companyId, orderIds, excludeInvoiceId) {
      if (orderIds.length === 0) return [];
      const rows = await prisma.invoiceItem.findMany({
        where: {
          companyId,
          orderId: { in: [...orderIds] },
          invoice: { status: { not: "VOID" }, ...(excludeInvoiceId === null ? {} : { id: { not: excludeInvoiceId } }) },
        },
        select: { orderId: true },
        distinct: ["orderId"],
      });
      return rows.flatMap((row) => (row.orderId === null ? [] : [row.orderId]));
    },

    async exchangeRateSnapshot(companyId, currency) {
      const company = await prisma.company.findUnique({ where: { id: companyId }, select: { baseCurrency: true } });
      if (company === null) return null;
      if (company.baseCurrency === currency) return RATE_SCALE;
      const rate = await prisma.exchangeRate.findUnique({
        where: { companyId_currency: { companyId, currency } },
        select: { rateScaled: true },
      });
      return rate === null ? null : rate.rateScaled;
    },
  };
}