import type { ExpenseCategory, OrderStatus } from "@prisma/client";
import { CURRENCIES, divRoundHalfAwayFromZero, type CurrencyCode, type RateTable } from "@/lib/money";
import {
  convertForView,
  parseStoredViewCurrency,
  rateTableOf,
  viewPrefsKey,
  type MoneyTotal,
} from "@/server/currency/view";
import { ApiError } from "@/server/http";
import { STATUS_FLOW } from "@/server/orders/status";
import {
  addDays,
  lastMonths,
  lastWeeks,
  localDateOf,
  localMidnight,
  resolvePeriod,
  safeZone,
  type Anchor,
  type LocalDate,
  type Period,
  type PeriodKind,
} from "./period";
import type { ByCurrency, CompanyInfo, EntityCounts, ReportsDeps } from "./ports";

export const MONTHS_BACK = 6;
export const WEEKS_BACK = 8;

const STATUS_ORDER: readonly OrderStatus[] = [...STATUS_FLOW, "CANCELLED"];

export interface PeriodInfo {
  kind: PeriodKind;
  key: string;
  from: Date;
  to: Date;
  timezone: string;
}

export interface PeriodContext {
  company: CompanyInfo;
  zone: string;
  now: Date;
  today: LocalDate;
  anchor: Anchor;
  period: Period;
}

export async function loadPeriodContext(
  deps: Pick<ReportsDeps, "repo" | "now">,
  companyId: string,
  kind: PeriodKind,
  anchor: Anchor | null,
): Promise<PeriodContext> {
  const company = await deps.repo.company(companyId);
  if (company === null) throw new ApiError(404, "NOT_FOUND");
  const zone = safeZone(company.timezone);
  const now = deps.now();
  const today = localDateOf(now, zone);
  const resolved = anchor ?? { year: today.year, month: today.month };
  return { company, zone, now, today, anchor: resolved, period: resolvePeriod(kind, resolved, zone) };
}

export const periodInfo = (context: PeriodContext): PeriodInfo => ({
  kind: context.period.kind,
  key: context.period.key,
  from: context.period.from,
  to: context.period.to,
  timezone: context.zone,
});

// ───────────── View currency (read-only) ─────────────

export async function loadViewContext(
  deps: Pick<ReportsDeps, "rates" | "kv">,
  companyId: string,
  userId: string,
  base: CurrencyCode,
): Promise<{ view: CurrencyCode | null; rates: RateTable }> {
  const view = parseStoredViewCurrency(await deps.kv.get(viewPrefsKey(userId)));
  if (view === null) return { view: null, rates: {} };
  return { view, rates: rateTableOf(await deps.rates.listRates(companyId), base) };
}

export function moneyTotals(by: ByCurrency): MoneyTotal[] {
  return CURRENCIES.flatMap((currency) => {
    const amountMinor = by[currency];
    return amountMinor === undefined ? [] : [{ currency, amountMinor }];
  });
}

/** Converts one per-currency map into the view currency; currencies without a rate land in `missing`. */
export function convertMap(
  by: ByCurrency,
  view: CurrencyCode,
  base: CurrencyCode,
  rates: RateTable,
  missing: Set<CurrencyCode>,
): bigint {
  const result = convertForView(moneyTotals(by), view, base, rates);
  for (const currency of result.missing) missing.add(currency);
  return result.amountMinor;
}

/** Margin in basis points (1250 = 12.5%), rounded half away from zero; null without revenue. */
export function marginBps(net: bigint, revenue: bigint): number | null {
  return revenue <= 0n ? null : Number(divRoundHalfAwayFromZero(net * 10_000n, revenue));
}

// ───────────── Checklist ─────────────

export type ChecklistKey = "vehicle" | "driver" | "client" | "order";

export interface Checklist {
  complete: boolean;
  items: Array<{ key: ChecklistKey; count: number; done: boolean }>;
}

/** Derived from real counts only. */
export function buildChecklist(counts: EntityCounts): Checklist {
  const items: Checklist["items"] = [
    { key: "vehicle", count: counts.vehicles, done: counts.vehicles > 0 },
    { key: "driver", count: counts.drivers, done: counts.drivers > 0 },
    { key: "client", count: counts.clients, done: counts.clients > 0 },
    { key: "order", count: counts.orders, done: counts.orders > 0 },
  ];
  return { complete: items.every((item) => item.done), items };
}

// ───────────── Finance ─────────────

export interface FinanceBlock {
  currency: CurrencyCode;
  revenueMinor: bigint;
  expensesMinor: bigint;
  netMinor: bigint;
  marginBps: number | null;
  receivedMinor: bigint;
  pendingMinor: bigint;
  monthly: Array<{ month: string; revenueMinor: bigint; profitMinor: bigint }>;
  expenseBreakdown: Array<{ category: ExpenseCategory; amountMinor: bigint }>;
}

export interface Finance {
  /** "per-currency": one block per currency that has data. "converted": one block in the view currency. */
  mode: "per-currency" | "converted";
  viewCurrency: CurrencyCode | null;
  hasData: boolean;
  missing: CurrencyCode[];
  blocks: FinanceBlock[];
}

export interface FinanceRaw {
  revenue: ByCurrency;
  expenses: ByCurrency;
  received: ByCurrency;
  pending: ByCurrency;
  months: Array<{ key: string; revenue: ByCurrency; expenses: ByCurrency }>;
  categories: Array<{ category: ExpenseCategory; currency: CurrencyCode; amountMinor: bigint }>;
}

const nonZero = (by: ByCurrency, currency: CurrencyCode): boolean => (by[currency] ?? 0n) !== 0n;

function presentCurrencies(raw: FinanceRaw): CurrencyCode[] {
  return CURRENCIES.filter(
    (currency) =>
      nonZero(raw.revenue, currency) ||
      nonZero(raw.expenses, currency) ||
      nonZero(raw.received, currency) ||
      nonZero(raw.pending, currency) ||
      raw.months.some((month) => nonZero(month.revenue, currency) || nonZero(month.expenses, currency)) ||
      raw.categories.some((item) => item.currency === currency && item.amountMinor !== 0n),
  );
}

function breakdown(items: Array<{ category: ExpenseCategory; amountMinor: bigint }>) {
  return items
    .filter((item) => item.amountMinor !== 0n)
    .sort((a, b) => (a.amountMinor === b.amountMinor ? a.category.localeCompare(b.category) : a.amountMinor > b.amountMinor ? -1 : 1));
}

function currencyBlock(raw: FinanceRaw, currency: CurrencyCode): FinanceBlock {
  const revenue = raw.revenue[currency] ?? 0n;
  const expenses = raw.expenses[currency] ?? 0n;
  return {
    currency,
    revenueMinor: revenue,
    expensesMinor: expenses,
    netMinor: revenue - expenses,
    marginBps: marginBps(revenue - expenses, revenue),
    receivedMinor: raw.received[currency] ?? 0n,
    pendingMinor: raw.pending[currency] ?? 0n,
    monthly: raw.months.map((month) => ({
      month: month.key,
      revenueMinor: month.revenue[currency] ?? 0n,
      profitMinor: (month.revenue[currency] ?? 0n) - (month.expenses[currency] ?? 0n),
    })),
    expenseBreakdown: breakdown(raw.categories.filter((item) => item.currency === currency)),
  };
}

function convertedBlock(
  raw: FinanceRaw,
  view: CurrencyCode,
  base: CurrencyCode,
  rates: RateTable,
  missing: Set<CurrencyCode>,
): FinanceBlock {
  const convert = (by: ByCurrency): bigint => convertMap(by, view, base, rates, missing);
  const revenue = convert(raw.revenue);
  const expenses = convert(raw.expenses);
  const perCategory = new Map<ExpenseCategory, ByCurrency>();
  for (const item of raw.categories) {
    const by = perCategory.get(item.category) ?? {};
    by[item.currency] = (by[item.currency] ?? 0n) + item.amountMinor;
    perCategory.set(item.category, by);
  }
  return {
    currency: view,
    revenueMinor: revenue,
    expensesMinor: expenses,
    netMinor: revenue - expenses,
    marginBps: marginBps(revenue - expenses, revenue),
    receivedMinor: convert(raw.received),
    pendingMinor: convert(raw.pending),
    monthly: raw.months.map((month) => {
      const monthRevenue = convert(month.revenue);
      return { month: month.key, revenueMinor: monthRevenue, profitMinor: monthRevenue - convert(month.expenses) };
    }),
    expenseBreakdown: breakdown([...perCategory].map(([category, by]) => ({ category, amountMinor: convert(by) }))),
  };
}

/** Pure: never mixes currencies unless a view currency is given, and never changes its inputs. */
export function buildFinance(
  raw: FinanceRaw,
  base: CurrencyCode,
  view: CurrencyCode | null,
  rates: RateTable,
): Finance {
  const present = presentCurrencies(raw);
  const hasData = present.length > 0;
  if (view === null) {
    return {
      mode: "per-currency",
      viewCurrency: null,
      hasData,
      missing: [],
      blocks: (hasData ? present : [base]).map((currency) => currencyBlock(raw, currency)),
    };
  }
  const missing = new Set<CurrencyCode>();
  const block = convertedBlock(raw, view, base, rates, missing);
  return {
    mode: "converted",
    viewCurrency: view,
    hasData,
    missing: CURRENCIES.filter((currency) => missing.has(currency)),
    blocks: [block],
  };
}

// ───────────── Dashboard ─────────────

export interface Dashboard {
  period: PeriodInfo;
  checklist: Checklist;
  kpis: {
    activeTrips: number;
    dueToday: number;
    overdue: number;
    vehicles: { free: number; total: number };
    drivers: { free: number; total: number };
  };
  ordersByStatus: Array<{ status: OrderStatus; count: number }>;
  tripsPerWeek: Array<{ weekStart: string; count: number }>;
  /** Null when the user has no FINANCE view. */
  finance: Finance | null;
}

export interface DashboardInput {
  companyId: string;
  userId: string;
  canFinance: boolean;
  kind: PeriodKind;
  anchor: Anchor | null;
}

export async function loadDashboard(
  deps: Pick<ReportsDeps, "repo" | "rates" | "kv" | "now">,
  input: DashboardInput,
): Promise<Dashboard> {
  const { companyId } = input;
  const context = await loadPeriodContext(deps, companyId, input.kind, input.anchor);
  const range = { from: context.period.from, to: context.period.to };
  const weeks = lastWeeks(context.today, WEEKS_BACK, context.zone);
  const dayEnd = localMidnight(addDays(context.today, 1), context.zone);

  const [counts, fleet, snapshot, byStatus, weekCounts] = await Promise.all([
    deps.repo.entityCounts(companyId),
    deps.repo.fleet(companyId),
    deps.repo.orderSnapshot(companyId, { now: context.now, dayEnd }),
    deps.repo.ordersByStatus(companyId, range),
    Promise.all(weeks.map((week) => deps.repo.tripCount(companyId, week))),
  ]);

  const countOf = new Map(byStatus.map((row) => [row.status, row.count] as const));
  const finance = input.canFinance ? await loadFinance(deps, input, context, range) : null;

  return {
    period: periodInfo(context),
    checklist: buildChecklist(counts),
    kpis: {
      activeTrips: snapshot.activeTrips,
      dueToday: snapshot.dueToday,
      overdue: snapshot.overdue,
      vehicles: { free: Math.max(0, fleet.vehiclesTotal - fleet.vehiclesBusy), total: fleet.vehiclesTotal },
      drivers: { free: Math.max(0, fleet.driversTotal - fleet.driversBusy), total: fleet.driversTotal },
    },
    ordersByStatus: STATUS_ORDER.map((status) => ({ status, count: countOf.get(status) ?? 0 })),
    tripsPerWeek: weeks.map((week, index) => ({ weekStart: week.start, count: weekCounts[index] ?? 0 })),
    finance,
  };
}

async function loadFinance(
  deps: Pick<ReportsDeps, "repo" | "rates" | "kv">,
  input: DashboardInput,
  context: PeriodContext,
  range: { from: Date; to: Date },
): Promise<Finance> {
  const { companyId, userId } = input;
  const months = lastMonths(context.anchor, MONTHS_BACK, context.zone);
  const [revenue, expenses, received, pending, categories, monthRevenue, monthExpenses, viewContext] = await Promise.all([
    deps.repo.revenue(companyId, range),
    deps.repo.expenses(companyId, range),
    deps.repo.received(companyId, range),
    deps.repo.pending(companyId),
    deps.repo.expensesByCategory(companyId, range),
    Promise.all(months.map((month) => deps.repo.revenue(companyId, month))),
    Promise.all(months.map((month) => deps.repo.expenses(companyId, month))),
    loadViewContext(deps, companyId, userId, context.company.baseCurrency),
  ]);
  const raw: FinanceRaw = {
    revenue,
    expenses,
    received,
    pending,
    categories,
    months: months.map((month, index) => ({
      key: month.key,
      revenue: monthRevenue[index] ?? {},
      expenses: monthExpenses[index] ?? {},
    })),
  };
  return buildFinance(raw, context.company.baseCurrency, viewContext.view, viewContext.rates);
}