import { CURRENCIES, divRoundHalfAwayFromZero, type CurrencyCode } from "@/lib/money";
import { loadPeriodContext, periodInfo, type PeriodInfo } from "./dashboard";
import type { Anchor, PeriodKind } from "./period";
import type { DeliveryRow, ReportsDeps, RouteCount } from "./ports";

export const TOP_N = 5;
export const DELIVERY_CAP = 5000;

export interface OnTime {
  delivered: number;
  onTime: number;
  /** On-time share in basis points; null without deliveries. */
  rateBps: number | null;
  /** True when more deliveries exist than were read. */
  truncated: boolean;
}

export interface Analytics {
  period: PeriodInfo;
  /** One list per currency, never mixed. Null without FINANCE view. */
  topClients: Array<{
    currency: CurrencyCode;
    clients: Array<{ clientId: string; name: string; revenueMinor: bigint }>;
  }> | null;
  topRoutes: RouteCount[];
  onTime: OnTime;
}

/** A delivery is on time when it happened at or before the planned delivery time. */
export function onTimeStats(rows: readonly DeliveryRow[], truncated: boolean): OnTime {
  const onTime = rows.filter((row) => row.actualDeliveryAt.getTime() <= row.plannedDeliveryAt.getTime()).length;
  return {
    delivered: rows.length,
    onTime,
    rateBps: rows.length === 0 ? null : Number(divRoundHalfAwayFromZero(BigInt(onTime) * 10_000n, BigInt(rows.length))),
    truncated,
  };
}

export interface AnalyticsInput {
  companyId: string;
  canFinance: boolean;
  kind: PeriodKind;
  anchor: Anchor | null;
}

/** The ANALYTICS add-on gate is checked by the caller (see handlers.ts). */
export async function loadAnalytics(
  deps: Pick<ReportsDeps, "repo" | "now">,
  input: AnalyticsInput,
): Promise<Analytics> {
  const { companyId } = input;
  const context = await loadPeriodContext(deps, companyId, input.kind, input.anchor);
  const range = { from: context.period.from, to: context.period.to };
  const [clients, routes, deliveries] = await Promise.all([
    input.canFinance ? deps.repo.topClients(companyId, range, TOP_N) : Promise.resolve(null),
    deps.repo.topRoutes(companyId, range, TOP_N),
    deps.repo.deliveries(companyId, range, DELIVERY_CAP),
  ]);

  const topClients =
    clients === null
      ? null
      : CURRENCIES.flatMap((currency) => {
          const list = clients
            .filter((row) => row.currency === currency)
            .sort((a, b) => (a.amountMinor === b.amountMinor ? a.name.localeCompare(b.name) : a.amountMinor > b.amountMinor ? -1 : 1))
            .slice(0, TOP_N)
            .map((row) => ({ clientId: row.clientId, name: row.name, revenueMinor: row.amountMinor }));
          return list.length === 0 ? [] : [{ currency, clients: list }];
        });

  return {
    period: periodInfo(context),
    topClients,
    topRoutes: [...routes]
      .sort((a, b) => b.count - a.count || a.originCity.localeCompare(b.originCity) || a.destinationCity.localeCompare(b.destinationCity))
      .slice(0, TOP_N),
    onTime: onTimeStats(deliveries.rows, deliveries.truncated),
  };
}