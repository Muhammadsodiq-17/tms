import type { ExpenseCategory, OrderStatus } from "@prisma/client";
import type { CurrencyCode } from "@/lib/money";

export type ChecklistKey = "vehicle" | "driver" | "client" | "order";

/** Where each first-run step is done. */
export const CHECKLIST_PATHS: Readonly<Record<ChecklistKey, string>> = {
  vehicle: "/vehicles",
  driver: "/drivers",
  client: "/clients",
  order: "/orders",
};

/** Money is a decimal string of minor units, exactly as the API sends it. */
export interface FinanceBlockJson {
  currency: CurrencyCode;
  revenueMinor: string;
  expensesMinor: string;
  netMinor: string;
  marginBps: number | null;
  receivedMinor: string;
  pendingMinor: string;
  monthly: Array<{ month: string; revenueMinor: string; profitMinor: string }>;
  expenseBreakdown: Array<{ category: ExpenseCategory; amountMinor: string }>;
}

export interface FinanceJson {
  mode: "per-currency" | "converted";
  viewCurrency: CurrencyCode | null;
  hasData: boolean;
  missing: CurrencyCode[];
  blocks: FinanceBlockJson[];
}

export interface DashboardJson {
  period: { kind: "month" | "quarter" | "year"; key: string; from: string; to: string; timezone: string };
  checklist: { complete: boolean; items: Array<{ key: ChecklistKey; count: number; done: boolean }> };
  kpis: {
    activeTrips: number;
    dueToday: number;
    overdue: number;
    vehicles: { free: number; total: number };
    drivers: { free: number; total: number };
  };
  ordersByStatus: Array<{ status: OrderStatus; count: number }>;
  tripsPerWeek: Array<{ weekStart: string; count: number }>;
  finance: FinanceJson | null;
}