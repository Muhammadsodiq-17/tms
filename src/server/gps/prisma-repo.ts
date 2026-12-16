import { Prisma, type PrismaClient } from "@prisma/client";
import type { GpsRepo } from "./ports";

const MAX_ATTEMPTS = 5;

/**
 * Postgres may abort a Serializable transaction even without a real conflict (P2034).
 * The documented remedy is to run it again, so retry a few times with a short random pause.
 */
export async function retryConflicts<T>(run: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await run();
    } catch (error) {
      const conflict = error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034";
      if (!conflict || attempt >= MAX_ATTEMPTS) throw error;
      await new Promise((resolve) => setTimeout(resolve, 20 + Math.random() * 60 * attempt));
    }
  }
}

const keySelect = { id: true, name: true, apiKeyPrefix: true, createdAt: true, lastUsedAt: true } as const;

export function createPrismaGpsRepo(db: PrismaClient): GpsRepo {
  return {
    findActiveKeyByHash(apiKeyHash) {
      return db.gpsIntegration.findFirst({
        where: { apiKeyHash, isActive: true, revokedAt: null, company: { isActive: true, deletedAt: null } },
        select: { id: true, companyId: true },
      });
    },
    async touchKey(companyId, id, at) {
      await db.gpsIntegration.updateMany({ where: { id, companyId }, data: { lastUsedAt: at } });
    },
    activeKey(companyId) {
      return db.gpsIntegration.findFirst({ where: { companyId, isActive: true }, select: keySelect });
    },
    createKey(companyId, key) {
      return retryConflicts(() => db.$transaction(
        async (tx) => {
          const existing = await tx.gpsIntegration.count({ where: { companyId, isActive: true } });
          if (existing > 0) return null;
          return tx.gpsIntegration.create({ data: { ...key, companyId }, select: keySelect });
        },
        { isolationLevel: "Serializable" },
      ));
    },
    rotateKey(companyId, key, now) {
      return retryConflicts(() => db.$transaction(
        async (tx) => {
          const revoked = await tx.gpsIntegration.updateMany({
            where: { companyId, isActive: true },
            data: { isActive: false, revokedAt: now },
          });
          if (revoked.count === 0) return null;
          return tx.gpsIntegration.create({ data: { ...key, companyId }, select: keySelect });
        },
        { isolationLevel: "Serializable" },
      ));
    },
    async revokeKeys(companyId, now) {
      const result = await db.gpsIntegration.updateMany({
        where: { companyId, isActive: true },
        data: { isActive: false, revokedAt: now },
      });
      return result.count;
    },
    async vehiclesByDevice(companyId, deviceIds) {
      const rows = await db.vehicle.findMany({
        where: { companyId, isActive: true, gpsDeviceId: { in: deviceIds } },
        select: { id: true, gpsDeviceId: true },
      });
      return rows.flatMap((row) => (row.gpsDeviceId === null ? [] : [{ vehicleId: row.id, deviceId: row.gpsDeviceId }]));
    },
    async recordedTimes(companyId, deviceId, from, to) {
      const rows = await db.gpsPoint.findMany({
        where: { companyId, deviceId, recordedAt: { gte: from, lte: to } },
        select: { recordedAt: true },
        orderBy: { recordedAt: "asc" },
      });
      return rows.map((row) => row.recordedAt);
    },
    async insertPoints(companyId, points) {
      if (points.length === 0) return 0;
      const result = await db.gpsPoint.createMany({
        data: points.map((point) => ({ ...point, companyId })),
        skipDuplicates: true,
      });
      return result.count;
    },
    async latestPositions(companyId) {
      const vehicles = await db.vehicle.findMany({
        where: { companyId, isActive: true },
        orderBy: { plate: "asc" },
        select: {
          id: true,
          plate: true,
          gpsDeviceId: true,
          // Newest point per vehicle, served by the (companyId, vehicleId, recordedAt) index.
          gpsPoints: {
            where: { companyId },
            orderBy: { recordedAt: "desc" },
            take: 1,
            select: { lat: true, lng: true, speed: true, heading: true, recordedAt: true, source: true },
          },
        },
      });
      return vehicles.map((vehicle) => ({
        vehicleId: vehicle.id,
        plate: vehicle.plate,
        deviceId: vehicle.gpsDeviceId,
        position: vehicle.gpsPoints[0] ?? null,
      }));
    },
    async setDevice(companyId, vehicleId, deviceId) {
      try {
        const result = await db.vehicle.updateMany({ where: { id: vehicleId, companyId }, data: { gpsDeviceId: deviceId } });
        return result.count === 0 ? "NOT_FOUND" : "OK";
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return "TAKEN";
        throw error;
      }
    },
    async status(companyId) {
      const [vehiclesWithDevice, vehiclesReporting, last] = await Promise.all([
        db.vehicle.count({ where: { companyId, isActive: true, gpsDeviceId: { not: null } } }),
        db.vehicle.count({ where: { companyId, isActive: true, gpsPoints: { some: { companyId } } } }),
        db.gpsPoint.aggregate({ where: { companyId }, _max: { recordedAt: true } }),
      ]);
      return { vehiclesWithDevice, vehiclesReporting, lastPointAt: last._max.recordedAt };
    },
  };
}