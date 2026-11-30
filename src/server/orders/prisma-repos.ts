import { Prisma } from "@prisma/client";
import type { PrismaClient } from "@prisma/client";
import { ApiError } from "@/server/http";
import { rowErrorsSchema, storedRowsSchema } from "@/server/import/orders-excel";
import type { AuditEntry } from "@/server/ports";
import { OCCUPYING_STATUSES, ONGOING_STATUSES, conflictsFor } from "./availability";
import { reserveOrderNumbers } from "./numbering";
import type { ImportJobRecord, OrderListQuery, OrderRecord, OrdersDeps, TripFilter, TripRecord } from "./ports";

type Repos = Pick<OrdersDeps, "orders" | "imports">;

const orderInclude = {
  client: { select: { id: true, name: true } },
  vehicle: { select: { id: true, plate: true } },
  driver: { select: { id: true, fullName: true } },
  cargoCategory: { select: { id: true, code: true, name: true, nameRu: true, nameEn: true } },
} satisfies Prisma.OrderInclude;
type OrderRow = Prisma.OrderGetPayload<{ include: typeof orderInclude }>;

function toRecord(row: OrderRow): OrderRecord {
  return {
    id: row.id,
    companyId: row.companyId,
    number: row.number,
    status: row.status,
    type: row.type,
    clientId: row.clientId,
    clientName: row.client.name,
    vehicleId: row.vehicleId,
    vehiclePlate: row.vehicle === null ? null : row.vehicle.plate,
    driverId: row.driverId,
    driverName: row.driver === null ? null : row.driver.fullName,
    cargoCategoryId: row.cargoCategoryId,
    categoryCode: row.cargoCategory.code,
    categoryName: row.cargoCategory.name,
    categoryNameRu: row.cargoCategory.nameRu,
    categoryNameEn: row.cargoCategory.nameEn,
    cargoDescription: row.cargoDescription,
    weightKg: row.weightKg,
    volumeM3: row.volumeM3 === null ? null : row.volumeM3.toNumber(),
    priceMinor: row.priceMinor,
    currency: row.currency,
    originCountry: row.originCountry,
    originCity: row.originCity,
    originAddress: row.originAddress,
    destinationCountry: row.destinationCountry,
    destinationCity: row.destinationCity,
    destinationAddress: row.destinationAddress,
    plannedPickupAt: row.plannedPickupAt,
    plannedDeliveryAt: row.plannedDeliveryAt,
    actualPickupAt: row.actualPickupAt,
    actualDeliveryAt: row.actualDeliveryAt,
    borderCrossing: row.borderCrossing,
    customsNotes: row.customsNotes,
    cmrNumber: row.cmrNumber,
    notes: row.notes,
    cancelledAt: row.cancelledAt,
    cancelReason: row.cancelReason,
    createdAt: row.createdAt,
  };
}

function auditData(entry: AuditEntry): Prisma.AuditLogUncheckedCreateInput {
  return {
    companyId: entry.companyId,
    actorId: entry.actorId,
    actorRole: entry.actorRole,
    action: entry.action,
    entityType: entry.entityType,
    entityId: entry.entityId,
    before: entry.before,
    after: entry.after,
    ip: entry.ip,
    userAgent: entry.userAgent,
  };
}

const tripSelect = {
  id: true,
  number: true,
  status: true,
  vehicleId: true,
  driverId: true,
  plannedPickupAt: true,
  plannedDeliveryAt: true,
  originCity: true,
  destinationCity: true,
} satisfies Prisma.OrderSelect;

function fetchTrips(db: Prisma.TransactionClient, companyId: string, filter: TripFilter): Promise<TripRecord[]> {
  const owners: Prisma.OrderWhereInput[] = [];
  if (filter.vehicleId !== null) owners.push({ vehicleId: filter.vehicleId });
  if (filter.driverId !== null) owners.push({ driverId: filter.driverId });
  if (owners.length === 0) owners.push({ vehicleId: { not: null } }, { driverId: { not: null } });
  return db.order.findMany({
    where: {
      companyId,
      status: { in: [...OCCUPYING_STATUSES] },
      ...(filter.excludeOrderId === null ? {} : { id: { not: filter.excludeOrderId } }),
      plannedPickupAt: { lte: filter.window.end },
      AND: [{ OR: [{ plannedDeliveryAt: { gt: filter.window.start } }, { status: { in: [...ONGOING_STATUSES] } }] }, { OR: owners }],
    },
    select: tripSelect,
  });
}

function listWhere(companyId: string, query: OrderListQuery): Prisma.OrderWhereInput {
  const where: Prisma.OrderWhereInput = { companyId };
  const and: Prisma.OrderWhereInput[] = [];
  if (query.type !== null) where.type = query.type;
  if (query.status !== null) where.status = query.status;
  if (query.clientId !== null) where.clientId = query.clientId;
  if (query.vehicleId !== null) where.vehicleId = query.vehicleId;
  if (query.driverId !== null) where.driverId = query.driverId;
  if (query.from !== null || query.to !== null) {
    where.plannedPickupAt = { ...(query.from === null ? {} : { gte: query.from }), ...(query.to === null ? {} : { lt: query.to }) };
  }
  if (query.q !== null) {
    const contains = { contains: query.q, mode: "insensitive" as const };
    and.push({
      OR: [{ number: contains }, { client: { is: { name: contains } } }, { originCity: contains }, { destinationCity: contains }, { cmrNumber: contains }, { cargoDescription: contains }],
    });
  }
  if (query.overdue) {
    and.push({
      OR: [
        { status: { in: ["NEW", "ASSIGNED", "LOADING", "IN_TRANSIT"] }, plannedDeliveryAt: { lt: query.now } },
        { status: { in: ["NEW", "ASSIGNED"] }, plannedPickupAt: { lt: query.now } },
      ],
    });
  }
  if (and.length > 0) where.AND = and;
  return where;
}

export function createOrdersRepos(prisma: PrismaClient): Repos {
  const orders: Repos["orders"] = {
    async list(companyId, query) {
      const where = listWhere(companyId, query);
      const [rows, total] = await prisma.$transaction([
        prisma.order.findMany({
          where,
          include: orderInclude,
          orderBy: [{ createdAt: "desc" }, { number: "desc" }],
          skip: query.offset,
          take: query.limit,
        }),
        prisma.order.count({ where }),
      ]);
      return { items: rows.map(toRecord), total };
    },
    async find(companyId, id) {
      const row = await prisma.order.findFirst({ where: { id, companyId }, include: orderInclude });
      return row === null ? null : toRecord(row);
    },
    async events(companyId, orderId) {
      const rows = await prisma.orderEvent.findMany({
        where: { companyId, orderId },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        include: { actor: { select: { fullName: true } } },
      });
      return rows.map((row) => ({
        id: row.id,
        type: row.type,
        fromStatus: row.fromStatus,
        toStatus: row.toStatus,
        note: row.note,
        actorName: row.actor === null ? null : row.actor.fullName,
        createdAt: row.createdAt,
      }));
    },
    create(companyId, input, actorId, now) {
      return prisma.$transaction(async (tx) => {
        const [number] = await reserveOrderNumbers(tx, companyId, 1, now.getUTCFullYear());
        if (number === undefined) throw new Error("number reservation returned nothing");
        const row = await tx.order.create({
          data: {
            companyId,
            number,
            status: "NEW",
            createdById: actorId,
            ...input,
            events: { create: { companyId, type: "CREATED", toStatus: "NEW", actorId } },
          },
          include: orderInclude,
        });
        return toRecord(row);
      });
    },
    async update(companyId, id, patch, allowedStatuses) {
      const result = await prisma.order.updateMany({ where: { id, companyId, status: { in: [...allowedStatuses] } }, data: patch });
      if (result.count === 0) {
        const exists = await prisma.order.count({ where: { id, companyId } });
        return exists === 0 ? { ok: false, reason: "NOT_FOUND" } : { ok: false, reason: "LOCKED" };
      }
      const row = await prisma.order.findFirst({ where: { id, companyId }, include: orderInclude });
      return row === null ? { ok: false, reason: "NOT_FOUND" } : { ok: true, order: toRecord(row) };
    },
    transition(companyId, id, change) {
      return prisma.$transaction(async (tx) => {
        const data: Prisma.OrderUncheckedUpdateManyInput = { status: change.to };
        if (change.to === "IN_TRANSIT") data.actualPickupAt = change.at;
        if (change.to === "DELIVERED") data.actualDeliveryAt = change.at;
        if (change.to === "CANCELLED") {
          data.cancelledAt = change.at;
          data.cancelReason = change.reason;
        }
        const result = await tx.order.updateMany({ where: { id, companyId, status: change.from }, data });
        if (result.count === 0) {
          const exists = await tx.order.count({ where: { id, companyId } });
          return exists === 0 ? { ok: false as const, reason: "NOT_FOUND" as const } : { ok: false as const, reason: "STALE" as const };
        }
        await tx.orderEvent.create({
          data: { companyId, orderId: id, type: "STATUS_CHANGE", fromStatus: change.from, toStatus: change.to, note: change.note ?? change.reason, actorId: change.actorId },
        });
        const row = await tx.order.findFirst({ where: { id, companyId }, include: orderInclude });
        if (row === null) return { ok: false as const, reason: "NOT_FOUND" as const };
        return { ok: true as const, order: toRecord(row) };
      });
    },
    assign(companyId, id, request) {
      return prisma.$transaction(async (tx) => {
        // Lock vehicle first, then driver, always in this order, so parallel assignments queue instead of deadlocking.
        await tx.$queryRaw`SELECT id FROM "Vehicle" WHERE id = ${request.vehicleId} AND "companyId" = ${companyId} FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM "Driver" WHERE id = ${request.driverId} AND "companyId" = ${companyId} FOR UPDATE`;
        const current = await tx.order.findFirst({ where: { id, companyId }, select: { status: true } });
        if (current === null) return { ok: false as const, reason: "NOT_FOUND" as const };
        if (current.status !== "NEW" && current.status !== "ASSIGNED") return { ok: false as const, reason: "NOT_ASSIGNABLE" as const };

        const trips = await fetchTrips(tx, companyId, {
          window: request.window,
          excludeOrderId: id,
          vehicleId: request.vehicleId,
          driverId: request.driverId,
          now: request.now,
        });
        const conflicts = conflictsFor(trips, { vehicleId: request.vehicleId, driverId: request.driverId }, request.window, request.now);
        if (conflicts.length > 0) return { ok: false as const, reason: "CONFLICT" as const, conflicts };

        const result = await tx.order.updateMany({
          where: { id, companyId, status: { in: ["NEW", "ASSIGNED"] } },
          data: { vehicleId: request.vehicleId, driverId: request.driverId, status: "ASSIGNED" },
        });
        if (result.count === 0) return { ok: false as const, reason: "NOT_ASSIGNABLE" as const };
        await tx.orderEvent.create({ data: { companyId, orderId: id, type: "ASSIGNMENT", note: request.note, actorId: request.actorId } });
        if (current.status === "NEW") {
          await tx.orderEvent.create({
            data: { companyId, orderId: id, type: "STATUS_CHANGE", fromStatus: "NEW", toStatus: "ASSIGNED", actorId: request.actorId },
          });
        }
        const row = await tx.order.findFirst({ where: { id, companyId }, include: orderInclude });
        if (row === null) return { ok: false as const, reason: "NOT_FOUND" as const };
        return { ok: true as const, order: toRecord(row) };
      });
    },
    activeTrips: (companyId, filter) => fetchTrips(prisma, companyId, filter),
    scheduleTrips: (companyId, from, to) =>
      prisma.order.findMany({
        where: {
          companyId,
          status: { not: "CANCELLED" },
          plannedPickupAt: { lt: to },
          AND: [
            { OR: [{ plannedDeliveryAt: { gte: from } }, { status: { in: [...ONGOING_STATUSES] } }] },
            { OR: [{ vehicleId: { not: null } }, { driverId: { not: null } }] },
          ],
        },
        select: tripSelect,
        orderBy: { plannedPickupAt: "asc" },
      }),
  };

  function toJob(row: Prisma.ImportJobGetPayload<Record<string, never>>): ImportJobRecord {
    const errors = rowErrorsSchema.safeParse(row.errors);
    const mapping = typeof row.mapping === "object" && row.mapping !== null && !Array.isArray(row.mapping) ? row.mapping : {};
    const rows = storedRowsSchema.safeParse("rows" in mapping ? mapping.rows : []);
    return {
      id: row.id,
      companyId: row.companyId,
      status: row.status,
      fileName: row.fileName,
      totalRows: row.totalRows,
      successRows: row.successRows,
      failedRows: row.failedRows,
      errors: errors.success ? errors.data : [],
      rows: rows.success ? rows.data : [],
      createdAt: row.createdAt,
    };
  }

  const imports: Repos["imports"] = {
    async lookups(companyId) {
      const [clients, categories] = await Promise.all([
        prisma.client.findMany({ where: { companyId }, select: { id: true, name: true, tin: true, isActive: true } }),
        prisma.cargoCategory.findMany({ where: { companyId }, select: { id: true, code: true, name: true, nameRu: true, nameEn: true, isActive: true } }),
      ]);
      return { clients, categories };
    },
    async createJob(companyId, input) {
      const row = await prisma.importJob.create({
        data: {
          companyId,
          kind: "ORDERS",
          status: "PENDING",
          fileKey: "inline",
          fileName: input.fileName,
          totalRows: input.totalRows,
          failedRows: input.failedRows,
          errors: input.errors,
          mapping: { rows: input.rows },
          createdById: input.actorId,
        },
      });
      return toJob(row);
    },
    async findJob(companyId, id) {
      const row = await prisma.importJob.findFirst({ where: { id, companyId, kind: "ORDERS" } });
      return row === null ? null : toJob(row);
    },
    async claimJob(companyId, id) {
      const result = await prisma.importJob.updateMany({
        where: { id, companyId, kind: "ORDERS", status: "PENDING" },
        data: { status: "RUNNING", startedAt: new Date() },
      });
      return result.count === 1;
    },
    async failJob(companyId, id, errors) {
      await prisma.importJob.updateMany({ where: { id, companyId }, data: { status: "FAILED", finishedAt: new Date(), errors } });
    },
    commitJob(companyId, id, rows, actorId, audit) {
      return prisma.$transaction(
        async (tx) => {
          const clientIds = [...new Set(rows.map((row) => row.clientId))];
          const categoryIds = [...new Set(rows.map((row) => row.cargoCategoryId))];
          const [clients, categories] = await Promise.all([
            tx.client.count({ where: { companyId, isActive: true, id: { in: clientIds } } }),
            tx.cargoCategory.count({ where: { companyId, isActive: true, id: { in: categoryIds } } }),
          ]);
          if (clients !== clientIds.length || categories !== categoryIds.length) throw new ApiError(409, "IMPORT_STALE");

          const now = new Date();
          const numbers = await reserveOrderNumbers(tx, companyId, rows.length, now.getUTCFullYear());
          for (let position = 0; position < rows.length; position += 1) {
            await tx.order.create({
              data: {
                companyId,
                number: numbers[position],
                status: "NEW",
                createdById: actorId,
                ...rows[position],
                events: { create: { companyId, type: "CREATED", toStatus: "NEW", actorId } },
              },
            });
          }
          await tx.importJob.updateMany({ where: { id, companyId }, data: { status: "COMPLETED", successRows: rows.length, finishedAt: now } });
          await tx.auditLog.create({ data: auditData(audit) });
          return { created: rows.length };
        },
        { timeout: 60_000, maxWait: 10_000 },
      );
    },
  };

  return { orders, imports };
}