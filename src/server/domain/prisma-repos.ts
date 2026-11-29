import { Prisma } from "@prisma/client";
import type { PrismaClient } from "@prisma/client";
import { normalizePlate } from "@/lib/plate";
import { ApiError } from "@/server/http";
import { DEFAULT_WARN_DAYS } from "@/server/documents/expiry";
import type { ActiveFilter, DeleteResult, DomainDeps, ListQuery, VehicleRecord } from "./ports";

type Repos = Pick<DomainDeps, "clients" | "vehicleKinds" | "vehicles" | "drivers" | "documents" | "plans">;

const activeWhere = (status: ActiveFilter): { isActive?: boolean } =>
  status === "all" ? {} : { isActive: status === "active" };

/** Turns a unique-constraint failure into a 409 with a readable code. */
function conflict(error: unknown, codes: Readonly<Record<string, string>>): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
    const target = error.meta?.target;
    const fields = Array.isArray(target) ? target.map(String) : typeof target === "string" ? [target] : [];
    for (const [field, code] of Object.entries(codes)) {
      if (fields.some((name) => name.includes(field))) throw new ApiError(409, code);
    }
    throw new ApiError(409, "DUPLICATE");
  }
  throw error;
}

const isInUse = (error: unknown): boolean =>
  error instanceof Prisma.PrismaClientKnownRequestError && (error.code === "P2003" || error.code === "P2014");

async function deleteScoped(run: () => Promise<{ count: number }>): Promise<DeleteResult> {
  try {
    return (await run()).count === 0 ? "not_found" : "deleted";
  } catch (error) {
    if (isInUse(error)) return "in_use";
    throw error;
  }
}

const kindSelect = { id: true, code: true, name: true, nameRu: true, nameEn: true } satisfies Prisma.VehicleKindSelect;
const vehicleInclude = { kind: { select: kindSelect } } satisfies Prisma.VehicleInclude;
type VehicleRow = Prisma.VehicleGetPayload<{ include: typeof vehicleInclude }>;

function toVehicle(row: VehicleRow): VehicleRecord {
  return {
    id: row.id,
    companyId: row.companyId,
    kindId: row.kindId,
    kind: row.kind,
    plate: row.plate,
    make: row.make,
    model: row.model,
    year: row.year,
    vin: row.vin,
    capacityKg: row.capacityKg,
    capacityVolumeM3: row.capacityVolumeM3 === null ? null : row.capacityVolumeM3.toNumber(),
    odometerKm: row.odometerKm,
    gpsDeviceId: row.gpsDeviceId,
    isActive: row.isActive,
    notes: row.notes,
  };
}

const driverSelect = {
  id: true,
  companyId: true,
  userId: true,
  fullName: true,
  phone: true,
  licenseNumber: true,
  licenseExpiresAt: true,
  hireDate: true,
  isActive: true,
  notes: true,
  user: { select: { id: true, fullName: true, phone: true } },
} satisfies Prisma.DriverSelect;

const VEHICLE_CONFLICTS = { plate: "PLATE_IN_USE", gpsDeviceId: "GPS_DEVICE_IN_USE" };
const DRIVER_CONFLICTS = { userId: "USER_ALREADY_LINKED", phone: "PHONE_IN_USE" };

export function createDomainRepos(prisma: PrismaClient): Repos {
  const clients: Repos["clients"] = {
    async list(companyId, query: ListQuery) {
      const where: Prisma.ClientWhereInput = { companyId, ...activeWhere(query.status) };
      if (query.q !== null) {
        where.OR = [
          { name: { contains: query.q, mode: "insensitive" } },
          { legalName: { contains: query.q, mode: "insensitive" } },
          { tin: { contains: query.q, mode: "insensitive" } },
          { phone: { contains: query.q } },
          { contactPerson: { contains: query.q, mode: "insensitive" } },
        ];
      }
      const [items, total] = await prisma.$transaction([
        prisma.client.findMany({ where, orderBy: { name: "asc" }, skip: query.offset, take: query.limit }),
        prisma.client.count({ where }),
      ]);
      return { items, total };
    },
    findById: (companyId, id) => prisma.client.findFirst({ where: { id, companyId } }),
    async create(companyId, input) {
      try {
        return await prisma.client.create({ data: { companyId, ...input } });
      } catch (error) {
        return conflict(error, { tin: "TIN_IN_USE" });
      }
    },
    async update(companyId, id, patch) {
      try {
        const result = await prisma.client.updateMany({ where: { id, companyId }, data: patch });
        if (result.count === 0) return null;
      } catch (error) {
        return conflict(error, { tin: "TIN_IN_USE" });
      }
      return prisma.client.findFirst({ where: { id, companyId } });
    },
    delete: (companyId, id) => deleteScoped(() => prisma.client.deleteMany({ where: { id, companyId } })),
    async invoiceRows(companyId, clientIds) {
      if (clientIds.length === 0) return [];
      const rows = await prisma.invoice.findMany({
        where: { companyId, clientId: { in: [...clientIds] } },
        select: {
          clientId: true,
          currency: true,
          status: true,
          totalMinor: true,
          payments: { where: { companyId, voidedAt: null }, select: { appliedMinor: true } },
        },
      });
      return rows.map((row) => ({
        clientId: row.clientId,
        currency: row.currency,
        status: row.status,
        totalMinor: row.totalMinor,
        paidMinor: row.payments.reduce((sum, payment) => sum + payment.appliedMinor, 0n),
      }));
    },
    async recentOrders(companyId, clientId, limit) {
      const [items, total] = await prisma.$transaction([
        prisma.order.findMany({
          where: { companyId, clientId },
          orderBy: { createdAt: "desc" },
          take: limit,
          select: {
            id: true,
            number: true,
            type: true,
            status: true,
            originCity: true,
            destinationCity: true,
            priceMinor: true,
            currency: true,
            plannedPickupAt: true,
          },
        }),
        prisma.order.count({ where: { companyId, clientId } }),
      ]);
      return { items, total };
    },
  };

  const vehicleKinds: Repos["vehicleKinds"] = {
    list: (companyId, status) =>
      prisma.vehicleKind.findMany({
        where: { companyId, ...activeWhere(status) },
        orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      }),
    findById: (companyId, id) => prisma.vehicleKind.findFirst({ where: { id, companyId } }),
    async create(companyId, input) {
      try {
        return await prisma.vehicleKind.create({ data: { companyId, ...input } });
      } catch (error) {
        return conflict(error, { code: "CODE_IN_USE" });
      }
    },
    async update(companyId, id, patch) {
      const result = await prisma.vehicleKind.updateMany({ where: { id, companyId }, data: patch });
      if (result.count === 0) return null;
      return prisma.vehicleKind.findFirst({ where: { id, companyId } });
    },
    delete: (companyId, id) => deleteScoped(() => prisma.vehicleKind.deleteMany({ where: { id, companyId } })),
  };

  const vehicles: Repos["vehicles"] = {
    async list(companyId, query) {
      const where: Prisma.VehicleWhereInput = { companyId, ...activeWhere(query.status) };
      if (query.kindId !== null) where.kindId = query.kindId;
      if (query.q !== null) {
        const plate = normalizePlate(query.q);
        where.OR = [
          ...(plate === "" ? [] : [{ plate: { contains: plate } }]),
          { make: { contains: query.q, mode: "insensitive" } },
          { model: { contains: query.q, mode: "insensitive" } },
          { gpsDeviceId: { contains: query.q, mode: "insensitive" } },
          { vin: { contains: query.q, mode: "insensitive" } },
        ];
      }
      const [rows, total] = await prisma.$transaction([
        prisma.vehicle.findMany({
          where,
          include: vehicleInclude,
          orderBy: { plate: "asc" },
          skip: query.offset,
          take: query.limit,
        }),
        prisma.vehicle.count({ where }),
      ]);
      return { items: rows.map(toVehicle), total };
    },
    async findById(companyId, id) {
      const row = await prisma.vehicle.findFirst({ where: { id, companyId }, include: vehicleInclude });
      return row === null ? null : toVehicle(row);
    },
    async createWithinLimit(companyId, input, maxActive) {
      try {
        return await prisma.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT id FROM "Company" WHERE id = ${companyId} FOR UPDATE`;
          if (maxActive !== null && input.isActive) {
            const used = await tx.vehicle.count({ where: { companyId, isActive: true } });
            if (used >= maxActive) return { ok: false as const, used };
          }
          const row = await tx.vehicle.create({ data: { companyId, ...input }, include: vehicleInclude });
          return { ok: true as const, vehicle: toVehicle(row) };
        });
      } catch (error) {
        return conflict(error, VEHICLE_CONFLICTS);
      }
    },
    async update(companyId, id, patch) {
      try {
        const result = await prisma.vehicle.updateMany({ where: { id, companyId }, data: patch });
        if (result.count === 0) return null;
      } catch (error) {
        return conflict(error, VEHICLE_CONFLICTS);
      }
      const row = await prisma.vehicle.findFirst({ where: { id, companyId }, include: vehicleInclude });
      return row === null ? null : toVehicle(row);
    },
    delete: (companyId, id) => deleteScoped(() => prisma.vehicle.deleteMany({ where: { id, companyId } })),
  };

  const drivers: Repos["drivers"] = {
    async list(companyId, query) {
      const where: Prisma.DriverWhereInput = { companyId, ...activeWhere(query.status) };
      if (query.q !== null) {
        where.OR = [
          { fullName: { contains: query.q, mode: "insensitive" } },
          { phone: { contains: query.q } },
          { licenseNumber: { contains: query.q, mode: "insensitive" } },
        ];
      }
      const [items, total] = await prisma.$transaction([
        prisma.driver.findMany({ where, select: driverSelect, orderBy: { fullName: "asc" }, skip: query.offset, take: query.limit }),
        prisma.driver.count({ where }),
      ]);
      return { items, total };
    },
    findById: (companyId, id) => prisma.driver.findFirst({ where: { id, companyId }, select: driverSelect }),
    findByUserId: (companyId, userId) => prisma.driver.findFirst({ where: { companyId, userId }, select: driverSelect }),
    async create(companyId, input) {
      try {
        return await prisma.driver.create({ data: { companyId, ...input }, select: driverSelect });
      } catch (error) {
        return conflict(error, DRIVER_CONFLICTS);
      }
    },
    async update(companyId, id, patch) {
      try {
        const result = await prisma.driver.updateMany({ where: { id, companyId }, data: patch });
        if (result.count === 0) return null;
      } catch (error) {
        return conflict(error, DRIVER_CONFLICTS);
      }
      return prisma.driver.findFirst({ where: { id, companyId }, select: driverSelect });
    },
    delete: (companyId, id) => deleteScoped(() => prisma.driver.deleteMany({ where: { id, companyId } })),
    listLinkableUsers: (companyId) =>
      prisma.user.findMany({
        where: { companyId, role: "DRIVER", status: { in: ["PENDING", "ACTIVE"] }, driver: { is: null } },
        select: { id: true, fullName: true, phone: true },
        orderBy: { fullName: "asc" },
      }),
  };

  const documents: Repos["documents"] = {
    async earliestExpiryByOwner(companyId, owner, ids) {
      const result = new Map<string, Date>();
      if (ids.length === 0) return result;
      const base = { companyId, deletedAt: null, expiresAt: { not: null } } satisfies Prisma.DocumentWhereInput;
      if (owner === "vehicle") {
        const rows = await prisma.document.groupBy({
          by: ["vehicleId"],
          where: { ...base, vehicleId: { in: [...ids] } },
          _min: { expiresAt: true },
        });
        for (const row of rows) {
          if (row.vehicleId !== null && row._min.expiresAt !== null) result.set(row.vehicleId, row._min.expiresAt);
        }
      } else {
        const rows = await prisma.document.groupBy({
          by: ["driverId"],
          where: { ...base, driverId: { in: [...ids] } },
          _min: { expiresAt: true },
        });
        for (const row of rows) {
          if (row.driverId !== null && row._min.expiresAt !== null) result.set(row.driverId, row._min.expiresAt);
        }
      }
      return result;
    },
    async warnDays(companyId) {
      const policy = await prisma.documentPolicy.findUnique({
        where: { companyId },
        select: { warnDaysBeforeExpiry: true },
      });
      return policy?.warnDaysBeforeExpiry ?? DEFAULT_WARN_DAYS;
    },
    async listExpiring(companyId, until) {
      const rows = await prisma.document.findMany({
        where: { companyId, deletedAt: null, expiresAt: { not: null, lte: until } },
        orderBy: { expiresAt: "asc" },
        take: 500,
        select: {
          id: true,
          type: true,
          title: true,
          expiresAt: true,
          vehicleId: true,
          driverId: true,
          clientId: true,
          orderId: true,
        },
      });
      return rows.flatMap((row) => (row.expiresAt === null ? [] : [{ ...row, expiresAt: row.expiresAt }]));
    },
  };

  const plans: Repos["plans"] = {
    subscription: (companyId) =>
      prisma.subscription.findUnique({
        where: { companyId },
        select: {
          status: true,
          trialEndsAt: true,
          currentPeriodEnd: true,
          plan: { select: { code: true, name: true, maxVehicles: true, maxUsers: true } },
        },
      }),
    countActiveVehicles: (companyId) => prisma.vehicle.count({ where: { companyId, isActive: true } }),
    countSeatUsers: (companyId) => prisma.user.count({ where: { companyId, status: { in: ["PENDING", "ACTIVE"] } } }),
  };

  return { clients, vehicleKinds, vehicles, drivers, documents, plans };
}