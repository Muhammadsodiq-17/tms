import type { Document, Prisma, PrismaClient } from "@prisma/client";
import type {
  DocumentFileRepo,
  DocumentListQuery,
  DocumentPatch,
  DocumentRecord,
  LinkCheck,
  OrderChoice,
  PdfOrderData,
  PublicDocumentFacts,
} from "./ports";

function toRecord(row: Document): DocumentRecord {
  return {
    id: row.id,
    companyId: row.companyId,
    type: row.type,
    title: row.title,
    fileKey: row.fileKey,
    fileName: row.fileName,
    mimeType: row.mimeType,
    sizeBytes: row.sizeBytes,
    expiresAt: row.expiresAt,
    required: row.required,
    qrToken: row.qrToken,
    orderId: row.orderId,
    vehicleId: row.vehicleId,
    driverId: row.driverId,
    clientId: row.clientId,
    invoiceId: row.invoiceId,
    uploadedById: row.uploadedById,
    notes: row.notes,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function listWhere(companyId: string, query: DocumentListQuery): Prisma.DocumentWhereInput {
  const where: Prisma.DocumentWhereInput = { companyId, deletedAt: null };
  if (query.type !== null) where.type = query.type;
  if (query.orderId !== null) where.orderId = query.orderId;
  if (query.vehicleId !== null) where.vehicleId = query.vehicleId;
  if (query.clientId !== null) where.clientId = query.clientId;
  // A driver is always limited to their own profile, whatever driverId the query asks for.
  if (query.onlyDriverId !== null) where.driverId = query.onlyDriverId;
  else if (query.driverId !== null) where.driverId = query.driverId;
  if (query.expiry === "expired") where.expiresAt = { lt: query.today };
  if (query.expiry === "soon") where.expiresAt = { gte: query.today, lte: query.soonUntil };
  if (query.q !== null) {
    const contains = { contains: query.q, mode: "insensitive" as const };
    where.OR = [{ title: contains }, { fileName: contains }];
  }
  return where;
}

export function createDocumentFileRepo(prisma: PrismaClient): DocumentFileRepo {
  return {
    async list(companyId, query) {
      const where = listWhere(companyId, query);
      const [rows, total] = await prisma.$transaction([
        prisma.document.findMany({
          where,
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          skip: query.offset,
          take: query.limit,
        }),
        prisma.document.count({ where }),
      ]);
      return { items: rows.map(toRecord), total };
    },

    async find(companyId, id) {
      const row = await prisma.document.findFirst({ where: { id, companyId, deletedAt: null } });
      return row === null ? null : toRecord(row);
    },

    async create(companyId, input) {
      const row = await prisma.document.create({ data: { companyId, ...input } });
      return toRecord(row);
    },

    async update(companyId, id, patch: DocumentPatch) {
      const data: Prisma.DocumentUpdateManyMutationInput = {};
      if (patch.title !== undefined) data.title = patch.title;
      if (patch.expiresAt !== undefined) data.expiresAt = patch.expiresAt;
      if (patch.required !== undefined) data.required = patch.required;
      if (patch.notes !== undefined) data.notes = patch.notes;
      const result = await prisma.document.updateMany({ where: { id, companyId, deletedAt: null }, data });
      if (result.count === 0) return null;
      const row = await prisma.document.findFirst({ where: { id, companyId, deletedAt: null } });
      return row === null ? null : toRecord(row);
    },

    async softDelete(companyId, id, at) {
      const result = await prisma.document.updateMany({ where: { id, companyId, deletedAt: null }, data: { deletedAt: at } });
      return result.count === 1;
    },

    async checkLinks(companyId, links): Promise<LinkCheck> {
      const exists = async (count: () => Promise<number>, id: string | null): Promise<boolean> => id === null || (await count()) === 1;
      const [orderOk, vehicleOk, driverOk, clientOk] = await Promise.all([
        exists(() => prisma.order.count({ where: { id: links.orderId ?? "", companyId } }), links.orderId),
        exists(() => prisma.vehicle.count({ where: { id: links.vehicleId ?? "", companyId } }), links.vehicleId),
        exists(() => prisma.driver.count({ where: { id: links.driverId ?? "", companyId } }), links.driverId),
        exists(() => prisma.client.count({ where: { id: links.clientId ?? "", companyId } }), links.clientId),
      ]);
      return { orderOk, vehicleOk, driverOk, clientOk };
    },

    /** Selects only what the public page may show: no title, notes, file data, ids, prices or people. */
    async findPublicFacts(qrToken): Promise<PublicDocumentFacts | null> {
      const row = await prisma.document.findFirst({
        where: { qrToken, deletedAt: null, company: { is: { deletedAt: null, isActive: true } } },
        select: {
          type: true,
          expiresAt: true,
          company: { select: { name: true } },
          order: { select: { number: true, cmrNumber: true } },
          invoice: { select: { number: true, status: true } },
        },
      });
      if (row === null) return null;
      return {
        type: row.type,
        expiresAt: row.expiresAt,
        companyName: row.company.name,
        orderNumber: row.order === null ? null : row.order.number,
        orderCmrNumber: row.order === null ? null : row.order.cmrNumber,
        invoiceNumber: row.invoice === null ? null : row.invoice.number,
        invoiceStatus: row.invoice === null ? null : row.invoice.status,
      };
    },

    async orderForPdf(companyId, orderId): Promise<PdfOrderData | null> {
      const [company, order] = await Promise.all([
        prisma.company.findFirst({
          where: { id: companyId },
          select: { name: true, legalName: true, tin: true, address: true, city: true, phone: true, timezone: true },
        }),
        prisma.order.findFirst({
          where: { id: orderId, companyId },
          include: {
            client: { select: { name: true, legalName: true, tin: true, address: true, city: true } },
            vehicle: { select: { plate: true, make: true, model: true } },
            driver: { select: { fullName: true, licenseNumber: true } },
          },
        }),
      ]);
      if (company === null || order === null) return null;
      return {
        company,
        client: order.client,
        order: {
          id: order.id,
          number: order.number,
          type: order.type,
          status: order.status,
          cmrNumber: order.cmrNumber,
          cargoDescription: order.cargoDescription,
          weightKg: order.weightKg,
          volumeM3: order.volumeM3 === null ? null : order.volumeM3.toNumber(),
          originCountry: order.originCountry,
          originCity: order.originCity,
          originAddress: order.originAddress,
          destinationCountry: order.destinationCountry,
          destinationCity: order.destinationCity,
          destinationAddress: order.destinationAddress,
          plannedPickupAt: order.plannedPickupAt,
          plannedDeliveryAt: order.plannedDeliveryAt,
          actualPickupAt: order.actualPickupAt,
          actualDeliveryAt: order.actualDeliveryAt,
          borderCrossing: order.borderCrossing,
          customsNotes: order.customsNotes,
          notes: order.notes,
        },
        vehicle: order.vehicle,
        driver: order.driver,
      };
    },

    async recentOrders(companyId, limit): Promise<OrderChoice[]> {
      const rows = await prisma.order.findMany({
        where: { companyId, status: { not: "CANCELLED" } },
        orderBy: [{ createdAt: "desc" }, { number: "desc" }],
        take: limit,
        select: { id: true, number: true, type: true, status: true, client: { select: { name: true } } },
      });
      return rows.map((row) => ({ id: row.id, number: row.number, type: row.type, status: row.status, clientName: row.client.name }));
    },
  };
}
