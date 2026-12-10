import type { ExpenseCategory, OrderStatus } from "@prisma/client";
import type { CurrencyCode } from "@/lib/money";
import type { GuardDeps } from "@/server/auth/guards";
import type { CurrencyRepo } from "@/server/currency/ports";
import type { KeyValueStore } from "@/server/kv";

/** Half-open [from, to). */
export interface Range {
  from: Date;
  to: Date;
}

/** Minor units per currency. A currency without an entry has no amount. */
export type ByCurrency = Partial<Record<CurrencyCode, bigint>>;

export interface CompanyInfo {
  timezone: string;
  baseCurrency: CurrencyCode;
}

export interface EntityCounts {
  vehicles: number;
  drivers: number;
  clients: number;
  orders: number;
}

export interface FleetCounts {
  vehiclesTotal: number;
  vehiclesBusy: number;
  driversTotal: number;
  driversBusy: number;
}

export interface OrderSnapshot {
  activeTrips: number;
  dueToday: number;
  overdue: number;
}

export interface TripOrderRow {
  id: string;
  number: string;
  status: OrderStatus;
  clientName: string;
  plannedPickupAt: Date;
}

export interface CategoryAmount {
  category: ExpenseCategory;
  currency: CurrencyCode;
  amountMinor: bigint;
}

export interface ClientRevenue {
  clientId: string;
  name: string;
  currency: CurrencyCode;
  amountMinor: bigint;
}

export interface RouteCount {
  originCity: string;
  destinationCity: string;
  count: number;
}

export interface DeliveryRow {
  plannedDeliveryAt: Date;
  actualDeliveryAt: Date;
}

/**
 * READ-ONLY. Every method takes companyId first and only reads that company's rows.
 * Revenue means invoice subtotals (before tax) of SENT, PARTIAL and PAID invoices by issue date.
 */
export interface ReportsRepo {
  company(companyId: string): Promise<CompanyInfo | null>;
  entityCounts(companyId: string): Promise<EntityCounts>;
  fleet(companyId: string): Promise<FleetCounts>;
  orderSnapshot(companyId: string, window: { now: Date; dayEnd: Date }): Promise<OrderSnapshot>;
  ordersByStatus(companyId: string, range: Range): Promise<Array<{ status: OrderStatus; count: number }>>;
  /** Orders that are not cancelled, by planned pickup. */
  tripCount(companyId: string, range: Range): Promise<number>;
  revenue(companyId: string, range: Range): Promise<ByCurrency>;
  expenses(companyId: string, range: Range): Promise<ByCurrency>;
  expensesByCategory(companyId: string, range: Range): Promise<CategoryAmount[]>;
  /** Applied amounts of payments that are not voided, in the invoice's currency, by payment date. */
  received(companyId: string, range: Range): Promise<ByCurrency>;
  /** Open SENT and PARTIAL invoices minus what was applied to them, per currency. */
  pending(companyId: string): Promise<ByCurrency>;
  tripOrders(companyId: string, range: Range, limit: number, offset: number): Promise<{ items: TripOrderRow[]; total: number }>;
  tripRevenue(companyId: string, orderIds: readonly string[]): Promise<Record<string, ByCurrency>>;
  tripExpenses(companyId: string, orderIds: readonly string[]): Promise<Record<string, ByCurrency>>;
  topClients(companyId: string, range: Range, limit: number): Promise<ClientRevenue[]>;
  topRoutes(companyId: string, range: Range, limit: number): Promise<RouteCount[]>;
  deliveries(companyId: string, range: Range, cap: number): Promise<{ rows: DeliveryRow[]; truncated: boolean }>;
}

export interface ReportsDeps extends GuardDeps {
  readonly now: () => Date;
  readonly repo: ReportsRepo;
  /** Read-only: the rates and the view currency belong to the currency module. */
  readonly rates: Pick<CurrencyRepo, "listRates">;
  readonly kv: Pick<KeyValueStore, "get">;
  hasAnalytics(companyId: string): Promise<boolean>;
}