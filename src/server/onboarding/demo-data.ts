import { Prisma, type PrismaClient } from "@prisma/client";
import { ApiError } from "@/server/http";

export const DEMO_LABEL = "[DEMO]";
const DAY_MS = 86_400_000;

/** Fixed ids mark demo records: renaming one does not hide it from removal. */
export function demoIds(companyId: string) {
  return {
    client: `demo-client-${companyId}`,
    vehicle: `demo-vehicle-${companyId}`,
    driver: `demo-driver-${companyId}`,
    order: `demo-order-${companyId}`,
  };
}

export async function createDemoData(db: PrismaClient, companyId: string, userId: string, now = new Date()): Promise<void> {
  const ids = demoIds(companyId);

  await db.$transaction(async (tx) => {
    if ((await tx.client.findFirst({ where: { id: ids.client, companyId }, select: { id: true } })) !== null) {
      throw new ApiError(409, "DEMO_EXISTS");
    }
    const kind = await tx.vehicleKind.findFirst({
      where: { companyId, isActive: true },
      orderBy: { sortOrder: "asc" },
      select: { id: true },
    });
    const category = await tx.cargoCategory.findFirst({
      where: { companyId },
      orderBy: { isUnrestricted: "desc" },
      select: { id: true },
    });
    if (kind === null || category === null) throw new ApiError(409, "DEMO_SETUP_MISSING");

    const subscription = await tx.subscription.findUnique({
      where: { companyId },
      select: { plan: { select: { maxVehicles: true } } },
    });
    const limit = subscription?.plan.maxVehicles ?? null;
    if (limit !== null && (await tx.vehicle.count({ where: { companyId, isActive: true } })) >= limit) {
      throw new ApiError(409, "DEMO_PLAN_LIMIT");
    }

    await tx.client.create({
      data: { id: ids.client, companyId, name: `${DEMO_LABEL} Namuna mijoz`, city: "Toshkent" },
    });
    await tx.vehicle.create({
      data: { id: ids.vehicle, companyId, kindId: kind.id, plate: "DEMO-001", make: DEMO_LABEL, capacityKg: 5000 },
    });
    await tx.driver.create({
      data: { id: ids.driver, companyId, fullName: `${DEMO_LABEL} Namuna haydovchi`, phone: "+998000000000" },
    });
    await tx.order.create({
      data: {
        id: ids.order,
        companyId,
        number: "DEMO-1",
        type: "LOCAL",
        clientId: ids.client,
        vehicleId: ids.vehicle,
        driverId: ids.driver,
        cargoCategoryId: category.id,
        cargoDescription: `${DEMO_LABEL} Namuna yuk`,
        weightKg: 1000,
        priceMinor: 150_000_000n,
        currency: "UZS",
        originCity: "Toshkent",
        destinationCity: "Samarqand",
        plannedPickupAt: new Date(now.getTime() + DAY_MS),
        plannedDeliveryAt: new Date(now.getTime() + 2 * DAY_MS),
        createdById: userId,
      },
    });
    await tx.orderEvent.create({
      data: { companyId, orderId: ids.order, type: "CREATED", toStatus: "NEW", actorId: userId },
    });
  });
}

/** All or nothing. Refuses while real records still point at demo ones. */
export async function removeDemoData(db: PrismaClient, companyId: string): Promise<{ removed: number }> {
  const ids = demoIds(companyId);

  try {
    return await db.$transaction(async (tx) => {
      const realOrders = await tx.order.count({
        where: {
          companyId,
          id: { not: ids.order },
          OR: [{ clientId: ids.client }, { vehicleId: ids.vehicle }, { driverId: ids.driver }],
        },
      });
      if (realOrders > 0) throw new ApiError(409, "DEMO_IN_USE");

      // The order goes first: it references the other three.
      const order = await tx.order.deleteMany({ where: { id: ids.order, companyId } });
      const client = await tx.client.deleteMany({ where: { id: ids.client, companyId } });
      const vehicle = await tx.vehicle.deleteMany({ where: { id: ids.vehicle, companyId } });
      const driver = await tx.driver.deleteMany({ where: { id: ids.driver, companyId } });
      return { removed: order.count + client.count + vehicle.count + driver.count };
    });
  } catch (error) {
    const restricted =
      error instanceof Prisma.PrismaClientKnownRequestError && (error.code === "P2003" || error.code === "P2014");
    if (restricted) throw new ApiError(409, "DEMO_IN_USE");
    throw error;
  }
}