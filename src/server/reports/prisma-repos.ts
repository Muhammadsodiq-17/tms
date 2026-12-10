import type { InvoiceStatus, OrderStatus, Prisma, PrismaClient } from "@prisma/client";
import { CURRENCIES, type CurrencyCode } from "@/lib/money";
import { ACTIVE_STATUSES } from "@/server/orders/status";
import type { ByCurrency, ReportsRepo } from "./ports";

const REVENUE_STATUSES: InvoiceStatus[] = ["SENT", "PARTIAL", "PAID"];
const OPEN_STATUSES: InvoiceStatus[] = ["SENT", "PARTIAL"];
const BUSY_STATUSES: OrderStatus[] = ["ASSIGNED", "LOADING", "IN_TRANSIT"];
const TRIP_STATUSES: OrderStatus[] = ["LOADING", "IN_TRANSIT"];
const DELIVERED_STATUSES: OrderStatus[] = ["DELIVERED", "INVOICED", "PAID"];

function add(by: ByCurrency, currency: CurrencyCode, amount: bigint | null | undefined): void {
  if (amount === null || amount === undefined || amount === 0n) return;
  by[currency] = (by[currency] ?? 0n) + amount;
}

/** Read-only: this repository never writes. */
export function createPrismaReportsRepo(db: PrismaClient): ReportsRepo {
  return {
    async company(companyId) {
      const row = await db.company.findFirst({
        where: { id: companyId, deletedAt: null },
        select: { timezone: true, baseCurrency: true },
      });
      return row === null ? null : { timezone: row.timezone, baseCurrency: row.baseCurrency };
    },

    async entityCounts(companyId) {
      const [vehicles, drivers, clients, orders] = await Promise.all([
        db.vehicle.count({ where: { companyId, isActive: true } }),
        db.driver.count({ where: { companyId, isActive: true } }),
        db.client.count({ where: { companyId, isActive: true } }),
        db.order.count({ where: { companyId } }),
      ]);
      return { vehicles, drivers, clients, orders };
    },

    async fleet(companyId) {
      const [vehiclesTotal, driversTotal, vehicleRows, driverRows] = await Promise.all([
        db.vehicle.count({ where: { companyId, isActive: true } }),
        db.driver.count({ where: { companyId, isActive: true } }),
        db.order.findMany({
          where: { companyId, status: { in: BUSY_STATUSES }, vehicle: { companyId, isActive: true } },
          distinct: ["vehicleId"],
          select: { vehicleId: true },
        }),
        db.order.findMany({
          where: { companyId, status: { in: BUSY_STATUSES }, driver: { companyId, isActive: true } },
          distinct: ["driverId"],
          select: { driverId: true },
        }),
      ]);
      return { vehiclesTotal, vehiclesBusy: vehicleRows.length, driversTotal, driversBusy: driverRows.length };
    },

    async orderSnapshot(companyId, window) {
      const active = [...ACTIVE_STATUSES];
      const [activeTrips, dueToday, overdue] = await Promise.all([
        db.order.count({ where: { companyId, status: { in: TRIP_STATUSES } } }),
        db.order.count({
          where: { companyId, status: { in: active }, plannedDeliveryAt: { gte: window.now, lt: window.dayEnd } },
        }),
        db.order.count({
          where: {
            companyId,
            status: { in: active },
            OR: [
              { plannedDeliveryAt: { lt: window.now } },
              { status: { in: ["NEW", "ASSIGNED"] }, plannedPickupAt: { lt: window.now } },
            ],
          },
        }),
      ]);
      return { activeTrips, dueToday, overdue };
    },

    async ordersByStatus(companyId, range) {
      const rows = await db.order.groupBy({
        by: ["status"],
        where: { companyId, plannedPickupAt: { gte: range.from, lt: range.to } },
        _count: { _all: true },
      });
      return rows.map((row) => ({ status: row.status, count: row._count._all }));
    },

    tripCount(companyId, range) {
      return db.order.count({
        where: { companyId, status: { not: "CANCELLED" }, plannedPickupAt: { gte: range.from, lt: range.to } },
      });
    },

    async revenue(companyId, range) {
      const rows = await db.invoice.groupBy({
        by: ["currency"],
        where: { companyId, status: { in: REVENUE_STATUSES }, issueDate: { gte: range.from, lt: range.to } },
        _sum: { subtotalMinor: true },
      });
      const out: ByCurrency = {};
      for (const row of rows) add(out, row.currency, row._sum.subtotalMinor);
      return out;
    },

    async expenses(companyId, range) {
      const rows = await db.expense.groupBy({
        by: ["currency"],
        where: { companyId, incurredAt: { gte: range.from, lt: range.to } },
        _sum: { amountMinor: true },
      });
      const out: ByCurrency = {};
      for (const row of rows) add(out, row.currency, row._sum.amountMinor);
      return out;
    },

    async expensesByCategory(companyId, range) {
      const rows = await db.expense.groupBy({
        by: ["category", "currency"],
        where: { companyId, incurredAt: { gte: range.from, lt: range.to } },
        _sum: { amountMinor: true },
      });
      return rows.flatMap((row) => {
        const amountMinor = row._sum.amountMinor;
        return amountMinor === null || amountMinor === 0n
          ? []
          : [{ category: row.category, currency: row.currency, amountMinor }];
      });
    },

    async received(companyId, range) {
      const out: ByCurrency = {};
      await Promise.all(
        CURRENCIES.map(async (currency) => {
          const result = await db.payment.aggregate({
            where: {
              companyId,
              voidedAt: null,
              paidAt: { gte: range.from, lt: range.to },
              invoice: { companyId, currency, status: { not: "VOID" } },
            },
            _sum: { appliedMinor: true },
          });
          add(out, currency, result._sum.appliedMinor);
        }),
      );
      return out;
    },

    async pending(companyId) {
      const out: ByCurrency = {};
      await Promise.all(
        CURRENCIES.map(async (currency) => {
          const [invoiced, applied] = await Promise.all([
            db.invoice.aggregate({
              where: { companyId, currency, status: { in: OPEN_STATUSES } },
              _sum: { totalMinor: true },
            }),
            db.payment.aggregate({
              where: { companyId, voidedAt: null, invoice: { companyId, currency, status: { in: OPEN_STATUSES } } },
              _sum: { appliedMinor: true },
            }),
          ]);
          const open = (invoiced._sum.totalMinor ?? 0n) - (applied._sum.appliedMinor ?? 0n);
          add(out, currency, open > 0n ? open : 0n);
        }),
      );
      return out;
    },

    async tripOrders(companyId, range, limit, offset) {
      const where: Prisma.OrderWhereInput = {
        companyId,
        status: { not: "CANCELLED" },
        plannedPickupAt: { gte: range.from, lt: range.to },
      };
      const [rows, total] = await Promise.all([
        db.order.findMany({
          where,
          orderBy: [{ plannedPickupAt: "desc" }, { id: "asc" }],
          take: limit,
          skip: offset,
          select: { id: true, number: true, status: true, plannedPickupAt: true, client: { select: { name: true } } },
        }),
        db.order.count({ where }),
      ]);
      return {
        total,
        items: rows.map((row) => ({
          id: row.id,
          number: row.number,
          status: row.status,
          clientName: row.client.name,
          plannedPickupAt: row.plannedPickupAt,
        })),
      };
    },

    async tripRevenue(companyId, orderIds) {
      const out: Record<string, ByCurrency> = {};
      if (orderIds.length === 0) return out;
      await Promise.all(
        CURRENCIES.map(async (currency) => {
          const rows = await db.invoiceItem.groupBy({
            by: ["orderId"],
            where: {
              companyId,
              orderId: { in: [...orderIds] },
              invoice: { companyId, currency, status: { in: REVENUE_STATUSES } },
            },
            _sum: { totalMinor: true },
          });
          for (const row of rows) {
            if (row.orderId !== null) add((out[row.orderId] ??= {}), currency, row._sum.totalMinor);
          }
        }),
      );
      return out;
    },

    async tripExpenses(companyId, orderIds) {
      const out: Record<string, ByCurrency> = {};
      if (orderIds.length === 0) return out;
      const rows = await db.expense.groupBy({
        by: ["orderId", "currency"],
        where: { companyId, orderId: { in: [...orderIds] } },
        _sum: { amountMinor: true },
      });
      for (const row of rows) {
        if (row.orderId !== null) add((out[row.orderId] ??= {}), row.currency, row._sum.amountMinor);
      }
      return out;
    },

    async topClients(companyId, range, limit) {
      const found: Array<{ clientId: string; currency: CurrencyCode; amountMinor: bigint }> = [];
      await Promise.all(
        CURRENCIES.map(async (currency) => {
          const rows = await db.invoice.groupBy({
            by: ["clientId"],
            where: {
              companyId,
              currency,
              status: { in: REVENUE_STATUSES },
              issueDate: { gte: range.from, lt: range.to },
            },
            _sum: { subtotalMinor: true },
            orderBy: { _sum: { subtotalMinor: "desc" } },
            take: limit,
          });
          for (const row of rows) {
            const amountMinor = row._sum.subtotalMinor ?? 0n;
            if (amountMinor > 0n) found.push({ clientId: row.clientId, currency, amountMinor });
          }
        }),
      );
      if (found.length === 0) return [];
      const clients = await db.client.findMany({
        where: { companyId, id: { in: [...new Set(found.map((row) => row.clientId))] } },
        select: { id: true, name: true },
      });
      const names = new Map(clients.map((client) => [client.id, client.name] as const));
      return found.map((row) => ({ ...row, name: names.get(row.clientId) ?? "" }));
    },

    async topRoutes(companyId, range, limit) {
      const rows = await db.order.groupBy({
        by: ["originCity", "destinationCity"],
        where: { companyId, status: { not: "CANCELLED" }, plannedPickupAt: { gte: range.from, lt: range.to } },
        _count: { _all: true },
        orderBy: { _count: { id: "desc" } },
        take: limit,
      });
      return rows.map((row) => ({
        originCity: row.originCity,
        destinationCity: row.destinationCity,
        count: row._count._all,
      }));
    },

    async deliveries(companyId, range, cap) {
      const rows = await db.order.findMany({
        where: {
          companyId,
          status: { in: DELIVERED_STATUSES },
          actualDeliveryAt: { gte: range.from, lt: range.to },
        },
        orderBy: { actualDeliveryAt: "asc" },
        take: cap + 1,
        select: { plannedDeliveryAt: true, actualDeliveryAt: true },
      });
      const kept = rows.slice(0, cap).flatMap((row) =>
        row.actualDeliveryAt === null
          ? []
          : [{ plannedDeliveryAt: row.plannedDeliveryAt, actualDeliveryAt: row.actualDeliveryAt }],
      );
      return { rows: kept, truncated: rows.length > cap };
    },
  };
}