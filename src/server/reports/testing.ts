import type { ExpenseCategory, InvoiceStatus, OrderStatus, Role } from "@prisma/client";
import { CURRENCIES, type CurrencyCode } from "@/lib/money";
import type { RateRecord } from "@/server/currency/ports";
import { APP_URL, NOW, sessionRequest } from "@/server/notifications/testing";
import type { PermissionEngine } from "@/server/permissions/engine";
import type { UserRecord, UserRepo } from "@/server/ports";
import type { ByCurrency, Range, ReportsDeps, ReportsRepo } from "./ports";

export { APP_URL, NOW, sessionRequest };

const d = (value: string): Date => new Date(value);

interface OrderRow {
  companyId: string;
  id: string;
  number: string;
  status: OrderStatus;
  clientId: string;
  vehicleId: string | null;
  driverId: string | null;
  originCity: string;
  destinationCity: string;
  plannedPickupAt: Date;
  plannedDeliveryAt: Date;
  actualDeliveryAt: Date | null;
}

interface InvoiceRow {
  companyId: string;
  id: string;
  clientId: string;
  status: InvoiceStatus;
  currency: CurrencyCode;
  subtotalMinor: bigint;
  totalMinor: bigint;
  issueDate: Date;
  items: Array<{ orderId: string | null; totalMinor: bigint }>;
}

interface PaymentRow {
  companyId: string;
  invoiceId: string;
  appliedMinor: bigint;
  paidAt: Date;
  voidedAt: Date | null;
}

interface ExpenseRow {
  companyId: string;
  category: ExpenseCategory;
  amountMinor: bigint;
  currency: CurrencyCode;
  incurredAt: Date;
  orderId: string | null;
}

const REVENUE: InvoiceStatus[] = ["SENT", "PARTIAL", "PAID"];
const OPEN: InvoiceStatus[] = ["SENT", "PARTIAL"];
const ACTIVE: OrderStatus[] = ["NEW", "ASSIGNED", "LOADING", "IN_TRANSIT"];
const BUSY: OrderStatus[] = ["ASSIGNED", "LOADING", "IN_TRANSIT"];
const DELIVERED: OrderStatus[] = ["DELIVERED", "INVOICED", "PAID"];

const inRange = (value: Date, range: Range): boolean => value >= range.from && value < range.to;
const sumInto = (by: ByCurrency, currency: CurrencyCode, value: bigint): void => {
  by[currency] = (by[currency] ?? 0n) + value;
};

function seedData() {
  const order = (id: string, status: OrderStatus, over: Partial<OrderRow>): OrderRow => ({
    companyId: "company-a",
    id,
    number: `TMS-${id}`,
    status,
    clientId: "c1",
    vehicleId: null,
    driverId: null,
    originCity: "Toshkent",
    destinationCity: "Samarqand",
    plannedPickupAt: d("2026-12-06T04:00:00.000Z"),
    plannedDeliveryAt: d("2026-12-09T10:00:00.000Z"),
    actualDeliveryAt: null,
    ...over,
  });
  const invoice = (
    id: string,
    clientId: string,
    status: InvoiceStatus,
    currency: CurrencyCode,
    subtotalMinor: bigint,
    totalMinor: bigint,
    issue: string,
    items: InvoiceRow["items"],
  ): InvoiceRow => ({ companyId: "company-a", id, clientId, status, currency, subtotalMinor, totalMinor, issueDate: d(issue), items });

  return {
    companies: new Map<string, { timezone: string; baseCurrency: CurrencyCode }>([
      ["company-a", { timezone: "Asia/Tashkent", baseCurrency: "UZS" }],
      ["company-b", { timezone: "America/New_York", baseCurrency: "USD" }],
      ["company-c", { timezone: "Asia/Tashkent", baseCurrency: "UZS" }],
    ]),
    vehicles: [
      { companyId: "company-a", id: "v1", isActive: true },
      { companyId: "company-a", id: "v2", isActive: true },
      { companyId: "company-a", id: "v3", isActive: false },
      { companyId: "company-a", id: "v4", isActive: true },
      { companyId: "company-b", id: "vb1", isActive: true },
    ],
    drivers: [
      { companyId: "company-a", id: "d1", isActive: true },
      { companyId: "company-a", id: "d2", isActive: true },
      { companyId: "company-a", id: "d3", isActive: false },
      { companyId: "company-a", id: "d4", isActive: true },
    ],
    clients: [
      { companyId: "company-a", id: "c1", name: "Client One", isActive: true },
      { companyId: "company-a", id: "c2", name: "Client Two", isActive: true },
      { companyId: "company-b", id: "cb1", name: "Client B", isActive: true },
    ],
    orders: [
      order("o1", "IN_TRANSIT", { vehicleId: "v1", driverId: "d1", plannedDeliveryAt: d("2026-12-07T12:00:00.000Z") }),
      order("o2", "DELIVERED", {
        vehicleId: "v1",
        driverId: "d1",
        plannedPickupAt: d("2026-12-03T04:00:00.000Z"),
        plannedDeliveryAt: d("2026-12-04T10:00:00.000Z"),
        actualDeliveryAt: d("2026-12-04T09:00:00.000Z"),
      }),
      order("o3", "NEW", { destinationCity: "Buxoro", plannedPickupAt: d("2026-12-06T03:00:00.000Z") }),
      order("o4", "ASSIGNED", {
        vehicleId: "v2",
        driverId: "d2",
        originCity: "Samarqand",
        destinationCity: "Toshkent",
        plannedPickupAt: d("2026-12-08T04:00:00.000Z"),
        plannedDeliveryAt: d("2026-12-08T12:00:00.000Z"),
      }),
      order("o5", "CANCELLED", { plannedPickupAt: d("2026-12-05T04:00:00.000Z") }),
      order("o6", "LOADING", { vehicleId: "v3", driverId: "d3", plannedPickupAt: d("2026-12-06T19:30:00.000Z") }),
      {
        ...order("ob1", "NEW", { plannedPickupAt: d("2026-12-08T04:00:00.000Z") }),
        companyId: "company-b",
        clientId: "cb1",
        number: "TMS-B1",
      },
    ] as OrderRow[],
    invoices: [
      invoice("i1", "c1", "SENT", "USD", 100_000n, 112_000n, "2026-12-02T10:00:00.000Z", [{ orderId: "o1", totalMinor: 100_000n }]),
      invoice("i2", "c1", "PAID", "UZS", 200_000_000n, 200_000_000n, "2026-12-03T10:00:00.000Z", [
        { orderId: "o2", totalMinor: 150_000_000n },
        { orderId: null, totalMinor: 50_000_000n },
      ]),
      invoice("i3", "c1", "DRAFT", "USD", 999_999n, 999_999n, "2026-12-04T10:00:00.000Z", [{ orderId: "o1", totalMinor: 999_999n }]),
      invoice("i4", "c1", "VOID", "UZS", 888_000n, 888_000n, "2026-12-04T10:00:00.000Z", [{ orderId: "o2", totalMinor: 888_000n }]),
      invoice("i5", "c2", "SENT", "USD", 50_000n, 56_000n, "2026-11-30T18:59:59.000Z", [{ orderId: "o3", totalMinor: 50_000n }]),
      invoice("i6", "c2", "SENT", "UZS", 1_000_000n, 1_000_000n, "2026-11-30T19:00:00.000Z", []),
      invoice("i7", "c2", "PAID", "UZS", 7_000_000n, 7_000_000n, "2026-12-31T19:00:00.000Z", []),
      { ...invoice("ib1", "cb1", "SENT", "USD", 777_777n, 777_777n, "2026-12-02T10:00:00.000Z", []), companyId: "company-b" },
      { ...invoice("ib2", "cb1", "SENT", "USD", 111_111n, 111_111n, "2026-12-01T03:00:00.000Z", []), companyId: "company-b" },
    ] as InvoiceRow[],
    payments: [
      { companyId: "company-a", invoiceId: "i1", appliedMinor: 40_000n, paidAt: d("2026-12-05T08:00:00.000Z"), voidedAt: null },
      { companyId: "company-a", invoiceId: "i1", appliedMinor: 5_000n, paidAt: d("2026-12-05T09:00:00.000Z"), voidedAt: d("2026-12-05T10:00:00.000Z") },
      { companyId: "company-a", invoiceId: "i2", appliedMinor: 200_000_000n, paidAt: d("2026-12-04T08:00:00.000Z"), voidedAt: null },
      { companyId: "company-a", invoiceId: "i5", appliedMinor: 6_000n, paidAt: d("2026-11-20T08:00:00.000Z"), voidedAt: null },
    ] as PaymentRow[],
    expenses: [
      { companyId: "company-a", category: "FUEL", amountMinor: 10_000n, currency: "USD", incurredAt: d("2026-12-05T10:00:00.000Z"), orderId: "o1" },
      { companyId: "company-a", category: "TOLL", amountMinor: 30_000_000n, currency: "UZS", incurredAt: d("2026-12-06T10:00:00.000Z"), orderId: "o2" },
      { companyId: "company-a", category: "FUEL", amountMinor: 20_000_000n, currency: "UZS", incurredAt: d("2026-12-06T10:00:00.000Z"), orderId: "o2" },
      { companyId: "company-a", category: "FUEL", amountMinor: 5_000_000n, currency: "UZS", incurredAt: d("2026-11-30T18:59:59.000Z"), orderId: null },
      { companyId: "company-a", category: "OTHER", amountMinor: 3_000_000n, currency: "UZS", incurredAt: d("2026-12-31T19:00:00.000Z"), orderId: null },
      { companyId: "company-b", category: "FUEL", amountMinor: 666_666n, currency: "USD", incurredAt: d("2026-12-03T10:00:00.000Z"), orderId: null },
    ] as ExpenseRow[],
  };
}

export function createReportsWorld() {
  const data = seedData();
  const prefs = new Map<string, string>();
  const rates: Array<RateRecord & { companyId: string }> = [];
  const analytics = new Set<string>(["company-a", "company-b"]);
  const mine = <T extends { companyId: string }>(rows: T[], companyId: string): T[] => rows.filter((row) => row.companyId === companyId);
  const invoiceOf = (id: string): InvoiceRow | undefined => data.invoices.find((invoice) => invoice.id === id);

  const repo: ReportsRepo = {
    async company(companyId) {
      return data.companies.get(companyId) ?? null;
    },
    async entityCounts(companyId) {
      return {
        vehicles: mine(data.vehicles, companyId).filter((row) => row.isActive).length,
        drivers: mine(data.drivers, companyId).filter((row) => row.isActive).length,
        clients: mine(data.clients, companyId).filter((row) => row.isActive).length,
        orders: mine(data.orders, companyId).length,
      };
    },
    async fleet(companyId) {
      const vehicles = mine(data.vehicles, companyId).filter((row) => row.isActive);
      const drivers = mine(data.drivers, companyId).filter((row) => row.isActive);
      const busy = mine(data.orders, companyId).filter((order) => BUSY.includes(order.status));
      return {
        vehiclesTotal: vehicles.length,
        vehiclesBusy: vehicles.filter((vehicle) => busy.some((order) => order.vehicleId === vehicle.id)).length,
        driversTotal: drivers.length,
        driversBusy: drivers.filter((driver) => busy.some((order) => order.driverId === driver.id)).length,
      };
    },
    async orderSnapshot(companyId, window) {
      const orders = mine(data.orders, companyId);
      return {
        activeTrips: orders.filter((o) => o.status === "LOADING" || o.status === "IN_TRANSIT").length,
        dueToday: orders.filter((o) => ACTIVE.includes(o.status) && o.plannedDeliveryAt >= window.now && o.plannedDeliveryAt < window.dayEnd).length,
        overdue: orders.filter(
          (o) =>
            ACTIVE.includes(o.status) &&
            (o.plannedDeliveryAt < window.now || ((o.status === "NEW" || o.status === "ASSIGNED") && o.plannedPickupAt < window.now)),
        ).length,
      };
    },
    async ordersByStatus(companyId, range) {
      const counts = new Map<OrderStatus, number>();
      for (const order of mine(data.orders, companyId)) {
        if (inRange(order.plannedPickupAt, range)) counts.set(order.status, (counts.get(order.status) ?? 0) + 1);
      }
      return [...counts].map(([status, count]) => ({ status, count }));
    },
    async tripCount(companyId, range) {
      return mine(data.orders, companyId).filter((o) => o.status !== "CANCELLED" && inRange(o.plannedPickupAt, range)).length;
    },
    async revenue(companyId, range) {
      const out: ByCurrency = {};
      for (const invoice of mine(data.invoices, companyId)) {
        if (REVENUE.includes(invoice.status) && inRange(invoice.issueDate, range)) sumInto(out, invoice.currency, invoice.subtotalMinor);
      }
      return out;
    },
    async expenses(companyId, range) {
      const out: ByCurrency = {};
      for (const expense of mine(data.expenses, companyId)) {
        if (inRange(expense.incurredAt, range)) sumInto(out, expense.currency, expense.amountMinor);
      }
      return out;
    },
    async expensesByCategory(companyId, range) {
      const groups = new Map<string, { category: ExpenseCategory; currency: CurrencyCode; amountMinor: bigint }>();
      for (const expense of mine(data.expenses, companyId)) {
        if (!inRange(expense.incurredAt, range)) continue;
        const key = `${expense.category}|${expense.currency}`;
        const found = groups.get(key);
        if (found === undefined) groups.set(key, { category: expense.category, currency: expense.currency, amountMinor: expense.amountMinor });
        else found.amountMinor += expense.amountMinor;
      }
      return [...groups.values()];
    },
    async received(companyId, range) {
      const out: ByCurrency = {};
      for (const payment of mine(data.payments, companyId)) {
        const invoice = invoiceOf(payment.invoiceId);
        if (invoice === undefined || invoice.companyId !== companyId || invoice.status === "VOID") continue;
        if (payment.voidedAt === null && inRange(payment.paidAt, range)) sumInto(out, invoice.currency, payment.appliedMinor);
      }
      return out;
    },
    async pending(companyId) {
      const totals: ByCurrency = {};
      for (const invoice of mine(data.invoices, companyId)) {
        if (OPEN.includes(invoice.status)) sumInto(totals, invoice.currency, invoice.totalMinor);
      }
      for (const payment of mine(data.payments, companyId)) {
        const invoice = invoiceOf(payment.invoiceId);
        if (invoice !== undefined && invoice.companyId === companyId && OPEN.includes(invoice.status) && payment.voidedAt === null) {
          sumInto(totals, invoice.currency, -payment.appliedMinor);
        }
      }
      const out: ByCurrency = {};
      for (const currency of CURRENCIES) {
        const open = totals[currency] ?? 0n;
        if (open > 0n) out[currency] = open;
      }
      return out;
    },
    async tripOrders(companyId, range, limit, offset) {
      const all = mine(data.orders, companyId)
        .filter((o) => o.status !== "CANCELLED" && inRange(o.plannedPickupAt, range))
        .sort((a, b) => b.plannedPickupAt.getTime() - a.plannedPickupAt.getTime() || a.id.localeCompare(b.id));
      return {
        total: all.length,
        items: all.slice(offset, offset + limit).map((o) => ({
          id: o.id,
          number: o.number,
          status: o.status,
          clientName: mine(data.clients, companyId).find((client) => client.id === o.clientId)?.name ?? "",
          plannedPickupAt: o.plannedPickupAt,
        })),
      };
    },
    async tripRevenue(companyId, orderIds) {
      const out: Record<string, ByCurrency> = {};
      for (const invoice of mine(data.invoices, companyId)) {
        if (!REVENUE.includes(invoice.status)) continue;
        for (const item of invoice.items) {
          if (item.orderId !== null && orderIds.includes(item.orderId)) sumInto((out[item.orderId] ??= {}), invoice.currency, item.totalMinor);
        }
      }
      return out;
    },
    async tripExpenses(companyId, orderIds) {
      const out: Record<string, ByCurrency> = {};
      for (const expense of mine(data.expenses, companyId)) {
        if (expense.orderId !== null && orderIds.includes(expense.orderId)) sumInto((out[expense.orderId] ??= {}), expense.currency, expense.amountMinor);
      }
      return out;
    },
    async topClients(companyId, range, limit) {
      const groups = new Map<string, { clientId: string; currency: CurrencyCode; amountMinor: bigint }>();
      for (const invoice of mine(data.invoices, companyId)) {
        if (!REVENUE.includes(invoice.status) || !inRange(invoice.issueDate, range)) continue;
        const key = `${invoice.clientId}|${invoice.currency}`;
        const found = groups.get(key);
        if (found === undefined) groups.set(key, { clientId: invoice.clientId, currency: invoice.currency, amountMinor: invoice.subtotalMinor });
        else found.amountMinor += invoice.subtotalMinor;
      }
      const rows: Array<{ clientId: string; name: string; currency: CurrencyCode; amountMinor: bigint }> = [];
      for (const currency of CURRENCIES) {
        [...groups.values()]
          .filter((group) => group.currency === currency)
          .sort((a, b) => (a.amountMinor > b.amountMinor ? -1 : 1))
          .slice(0, limit)
          .forEach((group) =>
            rows.push({ ...group, name: mine(data.clients, companyId).find((client) => client.id === group.clientId)?.name ?? "" }),
          );
      }
      return rows;
    },
    async topRoutes(companyId, range, limit) {
      const groups = new Map<string, { originCity: string; destinationCity: string; count: number }>();
      for (const order of mine(data.orders, companyId)) {
        if (order.status === "CANCELLED" || !inRange(order.plannedPickupAt, range)) continue;
        const key = `${order.originCity}|${order.destinationCity}`;
        const found = groups.get(key);
        if (found === undefined) groups.set(key, { originCity: order.originCity, destinationCity: order.destinationCity, count: 1 });
        else found.count += 1;
      }
      return [...groups.values()].sort((a, b) => b.count - a.count).slice(0, limit);
    },
    async deliveries(companyId, range, cap) {
      const rows = mine(data.orders, companyId).flatMap((order) =>
        DELIVERED.includes(order.status) && order.actualDeliveryAt !== null && inRange(order.actualDeliveryAt, range)
          ? [{ plannedDeliveryAt: order.plannedDeliveryAt, actualDeliveryAt: order.actualDeliveryAt }]
          : [],
      );
      return { rows: rows.slice(0, cap), truncated: rows.length > cap };
    },
  };

  const user = (id: string, companyId: string, role: Role, locale: UserRecord["locale"]): UserRecord => ({
    id,
    companyId,
    role,
    status: "ACTIVE",
    fullName: id,
    phone: null,
    email: null,
    locale,
    inviteExpiresAt: null,
  });
  const users: UserRecord[] = [
    user("owner-a", "company-a", "OWNER", "uz"),
    user("manager-a", "company-a", "MANAGER", "ru"),
    user("dispatcher-a", "company-a", "DISPATCHER", "uz"),
    user("accountant-a", "company-a", "ACCOUNTANT", "uz"),
    user("driver-a", "company-a", "DRIVER", "uz"),
    user("owner-b", "company-b", "OWNER", "en"),
    user("owner-c", "company-c", "OWNER", "uz"),
  ];
  // The OWNER is always allowed; everyone else only through the matrix.
  const grants = new Set<string>([
    "company-a|MANAGER|REPORTS|VIEW",
    "company-a|MANAGER|FINANCE|VIEW",
    "company-a|DISPATCHER|REPORTS|VIEW",
    "company-a|ACCOUNTANT|FINANCE|VIEW",
  ]);

  const deps: ReportsDeps = {
    now: () => NOW,
    repo,
    kv: { get: async (key: string) => prefs.get(key) ?? null },
    rates: { listRates: async (companyId: string) => rates.filter((rate) => rate.companyId === companyId) },
    hasAnalytics: async (companyId: string) => analytics.has(companyId),
    sessions: {
      create: async (userId) => ({ token: userId, expiresAt: NOW }),
      read: async (token) => (users.some((item) => item.id === token) ? { userId: token } : null),
      destroy: async () => {},
    },
    users: { findById: async (id: string) => users.find((item) => item.id === id) ?? null } as unknown as UserRepo,
    engine: {
      can: async (companyId: string, role: Role, area: string, action: string) =>
        role === "OWNER" || grants.has(`${companyId}|${role}|${area}|${action}`),
    } as unknown as PermissionEngine,
  };

  const snapshot = (): string =>
    JSON.stringify([data, [...prefs], rates, [...analytics]], (_key, value: unknown) => {
      if (typeof value === "bigint") return value.toString();
      if (value instanceof Map) return [...value];
      return value;
    });

  return { deps, data, prefs, rates, analytics, snapshot };
}

export type ReportsWorld = ReturnType<typeof createReportsWorld>;

/** Stores the view currency exactly like /api/me/preferences does. */
export function setViewCurrency(world: ReportsWorld, userId: string, currency: CurrencyCode): void {
  world.prefs.set(`prefs:user:${userId}`, JSON.stringify({ currencyView: currency }));
}

export function setUsdRate(world: ReportsWorld, companyId: string, rateScaled: bigint): void {
  world.rates.push({ companyId, currency: "USD", rateScaled, updatedAt: NOW, updatedByName: null });
}