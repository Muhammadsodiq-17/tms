import type { OrderStatus } from "@prisma/client";
import { CURRENCIES, type CurrencyCode } from "@/lib/money";
import { convertMap, loadPeriodContext, loadViewContext, periodInfo, type PeriodInfo } from "./dashboard";
import type { Anchor, PeriodKind } from "./period";
import type { ByCurrency, ReportsDeps } from "./ports";

export interface TripLine {
  currency: CurrencyCode;
  revenueMinor: bigint;
  expensesMinor: bigint;
  profitMinor: bigint;
}

export interface TripConverted extends TripLine {
  missing: CurrencyCode[];
}

export interface TripProfitRow {
  orderId: string;
  number: string;
  status: OrderStatus;
  clientName: string;
  plannedPickupAt: Date;
  /** One line per currency that has revenue or linked expenses. Empty when the order has neither. */
  lines: TripLine[];
  /** Set only when the user picked a view currency. */
  converted: TripConverted | null;
}

export interface TripProfit {
  period: PeriodInfo;
  viewCurrency: CurrencyCode | null;
  total: number;
  limit: number;
  offset: number;
  items: TripProfitRow[];
}

export interface TripProfitInput {
  companyId: string;
  userId: string;
  kind: PeriodKind;
  anchor: Anchor | null;
  limit: number;
  offset: number;
}

/**
 * Profit per order and currency: revenue from the invoice items linked to the order (SENT, PARTIAL and
 * PAID invoices, any issue date) minus the expenses linked to it. Orders belong to the period by planned pickup.
 */
export async function loadTripProfit(
  deps: Pick<ReportsDeps, "repo" | "rates" | "kv" | "now">,
  input: TripProfitInput,
): Promise<TripProfit> {
  const { companyId } = input;
  const context = await loadPeriodContext(deps, companyId, input.kind, input.anchor);
  const [viewContext, page] = await Promise.all([
    loadViewContext(deps, companyId, input.userId, context.company.baseCurrency),
    deps.repo.tripOrders(companyId, { from: context.period.from, to: context.period.to }, input.limit, input.offset),
  ]);
  const ids = page.items.map((order) => order.id);
  const [revenue, expenses] = await Promise.all([deps.repo.tripRevenue(companyId, ids), deps.repo.tripExpenses(companyId, ids)]);

  const items = page.items.map((order): TripProfitRow => {
    const revenueBy: ByCurrency = revenue[order.id] ?? {};
    const expenseBy: ByCurrency = expenses[order.id] ?? {};
    const lines = CURRENCIES.flatMap((currency): TripLine[] => {
      const revenueMinor = revenueBy[currency] ?? 0n;
      const expensesMinor = expenseBy[currency] ?? 0n;
      if (revenueMinor === 0n && expensesMinor === 0n) return [];
      return [{ currency, revenueMinor, expensesMinor, profitMinor: revenueMinor - expensesMinor }];
    });
    let converted: TripConverted | null = null;
    if (viewContext.view !== null) {
      const missing = new Set<CurrencyCode>();
      const base = context.company.baseCurrency;
      const revenueMinor = convertMap(revenueBy, viewContext.view, base, viewContext.rates, missing);
      const expensesMinor = convertMap(expenseBy, viewContext.view, base, viewContext.rates, missing);
      converted = {
        currency: viewContext.view,
        revenueMinor,
        expensesMinor,
        profitMinor: revenueMinor - expensesMinor,
        missing: CURRENCIES.filter((currency) => missing.has(currency)),
      };
    }
    return {
      orderId: order.id,
      number: order.number,
      status: order.status,
      clientName: order.clientName,
      plannedPickupAt: order.plannedPickupAt,
      lines,
      converted,
    };
  });

  return {
    period: periodInfo(context),
    viewCurrency: viewContext.view,
    total: page.total,
    limit: input.limit,
    offset: input.offset,
    items,
  };
}