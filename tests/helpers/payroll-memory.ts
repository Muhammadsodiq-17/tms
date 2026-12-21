import type { OrderStatus } from "@prisma/client";
import { COUNTED_STATUSES, type PayrollDeps, type PayrollDriver, type PayrollRecord, type PayrollRepo } from "@/server/payroll/ports";
import { APP_URL, createTestWorld } from "./memory";

const fakeId = (n: number): string => `c${String(n).padStart(24, "0")}`;

interface MemoryOrder {
  companyId: string;
  driverId: string;
  status: OrderStatus;
  actual: Date | null;
  planned: Date;
}

function createMemoryPayrollRepo(now: () => Date) {
  const drivers: Array<PayrollDriver & { companyId: string }> = [];
  const orders: MemoryOrder[] = [];
  const entries: Array<{ companyId: string; record: PayrollRecord }> = [];
  let counter = 0;
  const stamp = (): Date => new Date(now().getTime() + ++counter);
  const rowOf = (companyId: string, id: string) => entries.find((r) => r.companyId === companyId && r.record.id === id);
  const clashes = (companyId: string, driverId: string, from: Date, to: Date): boolean =>
    entries.some(
      (r) => r.companyId === companyId && r.record.driverId === driverId && r.record.periodStart <= to && r.record.periodEnd >= from,
    );

  const repo: PayrollRepo = {
    async listDrivers(companyId) {
      return drivers.filter((d) => d.companyId === companyId);
    },
    async findDriver(companyId, driverId) {
      return drivers.find((d) => d.companyId === companyId && d.id === driverId) ?? null;
    },
    async updateDriverPay(companyId, driverId, pay) {
      const driver = drivers.find((d) => d.companyId === companyId && d.id === driverId);
      if (driver === undefined) return null;
      Object.assign(driver, pay);
      return driver;
    },
    async countTrips(companyId, driverId, from, to) {
      return orders.filter((o) => {
        const at = o.actual ?? o.planned;
        const counted = (COUNTED_STATUSES as readonly OrderStatus[]).includes(o.status);
        return o.companyId === companyId && o.driverId === driverId && counted && at >= from && at <= to;
      }).length;
    },
    async overlaps(companyId, driverId, from, to) {
      return clashes(companyId, driverId, from, to);
    },
    async list(companyId, query) {
      const items = entries
        .filter((r) => r.companyId === companyId)
        .map((r) => r.record)
        .filter((e) => query.driverId === null || e.driverId === query.driverId)
        .filter((e) => query.status === "all" || (query.status === "paid") === (e.paidAt !== null));
      return { items: items.slice(query.offset, query.offset + query.limit), total: items.length };
    },
    async find(companyId, id) {
      return rowOf(companyId, id)?.record ?? null;
    },
    async create(companyId, input) {
      if (clashes(companyId, input.driverId, input.periodStart, input.periodEnd)) return { ok: false, reason: "OVERLAP" };
      const at = stamp();
      const record: PayrollRecord = { ...input, id: fakeId(1000 + counter), driverName: "Driver", paidAt: null, createdAt: at, updatedAt: at };
      entries.push({ companyId, record });
      return { ok: true, entry: record };
    },
    async update(companyId, id, expectedUpdatedAt, patch) {
      const row = rowOf(companyId, id);
      if (row === undefined) return { ok: false, reason: "NOT_FOUND" };
      if (row.record.paidAt !== null) return { ok: false, reason: "PAID" };
      if (row.record.updatedAt.getTime() !== expectedUpdatedAt.getTime()) return { ok: false, reason: "CONFLICT" };
      row.record = { ...row.record, ...patch, updatedAt: stamp() };
      return { ok: true, entry: row.record };
    },
    async markPaid(companyId, id, paidAt) {
      const row = rowOf(companyId, id);
      if (row === undefined) return { ok: false, reason: "NOT_FOUND" };
      if (row.record.paidAt !== null) return { ok: false, reason: "PAID" };
      row.record = { ...row.record, paidAt, updatedAt: stamp() };
      return { ok: true, entry: row.record };
    },
    async delete(companyId, id) {
      const row = rowOf(companyId, id);
      if (row === undefined) return { ok: false, reason: "NOT_FOUND" };
      if (row.record.paidAt !== null) return { ok: false, reason: "PAID" };
      entries.splice(entries.indexOf(row), 1);
      return { ok: true };
    },
  };

  return {
    repo,
    count: (): number => entries.length,
    addDriver(companyId: string): string {
      const id = fakeId(++counter);
      drivers.push({
        companyId,
        id,
        fullName: "Driver",
        payCurrency: "UZS",
        defaultBasePayMinor: BigInt(1_000_000),
        defaultPerTripPayMinor: BigInt(50_000),
      });
      return id;
    },
    addOrder(order: MemoryOrder): void {
      orders.push(order);
    },
  };
}

export async function createPayrollWorld() {
  const world = createTestWorld();
  const memory = createMemoryPayrollRepo(world.deps.now);
  const deps: PayrollDeps = {
    sessions: world.deps.sessions,
    users: world.deps.users,
    engine: world.deps.engine,
    now: world.deps.now,
    appUrl: APP_URL,
    payroll: memory.repo,
  };
  const acme = world.addCompany("Acme", "+998901000001");
  const other = world.addCompany("Other", "+998902000002");
  const driverUser = world.addUser({ companyId: acme.companyId, role: "DRIVER", phone: "+998903000003" });
  return {
    deps,
    memory,
    companyId: acme.companyId,
    driverId: memory.addDriver(acme.companyId),
    secondDriverId: memory.addDriver(acme.companyId),
    cookie: await world.cookieFor(acme.ownerId),
    otherCookie: await world.cookieFor(other.ownerId),
    driverCookie: await world.cookieFor(driverUser.id),
  };
}