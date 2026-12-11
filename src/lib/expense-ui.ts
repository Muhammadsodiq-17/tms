import { formatMinor, isCurrencyCode, tryParseMinor, type CurrencyCode } from "@/lib/money";

export interface ExpenseFormValues {
  category: string;
  amount: string;
  currency: string;
  incurredAt: string;
  description: string;
  orderId: string;
  vehicleId: string;
  driverId: string;
}

export interface ExpenseJsonLike {
  category: string;
  amountMinor: string;
  currency: string;
  incurredAt: string;
  description: string | null;
  orderId: string | null;
  vehicleId: string | null;
  driverId: string | null;
}

export function emptyExpenseValues(today: string, currency: CurrencyCode = "UZS"): ExpenseFormValues {
  return {
    category: "OTHER",
    amount: "",
    currency,
    incurredAt: today,
    description: "",
    orderId: "",
    vehicleId: "",
    driverId: "",
  };
}

/** Amount is shown as typed text ("1,500.00"), which parseMinor reads back without loss. */
export function expenseInitial(expense: ExpenseJsonLike): ExpenseFormValues {
  const currency = isCurrencyCode(expense.currency) ? expense.currency : "UZS";
  return {
    category: expense.category,
    amount: formatMinor(BigInt(expense.amountMinor), currency, "en", { fraction: "always" }),
    currency,
    incurredAt: expense.incurredAt.slice(0, 10),
    description: expense.description ?? "",
    orderId: expense.orderId ?? "",
    vehicleId: expense.vehicleId ?? "",
    driverId: expense.driverId ?? "",
  };
}

export type ExpenseBodyResult =
  | { ok: true; body: Record<string, unknown> }
  | { ok: false; code: "INVALID_AMOUNT" | "INVALID_DATE" };

/**
 * Turns what the person typed into the API body. The amount goes out as a decimal string of
 * minor units, never as a number. The server validates everything again.
 */
export function buildExpenseBody(values: ExpenseFormValues): ExpenseBodyResult {
  if (!isCurrencyCode(values.currency)) return { ok: false, code: "INVALID_AMOUNT" };
  const minor = tryParseMinor(values.amount, values.currency);
  if (minor === null || minor <= 0n) return { ok: false, code: "INVALID_AMOUNT" };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(values.incurredAt)) return { ok: false, code: "INVALID_DATE" };
  const idOrNull = (value: string): string | null => (value === "" ? null : value);
  return {
    ok: true,
    body: {
      category: values.category,
      amountMinor: minor.toString(),
      currency: values.currency,
      incurredAt: values.incurredAt,
      description: values.description.trim(),
      orderId: idOrNull(values.orderId),
      vehicleId: idOrNull(values.vehicleId),
      driverId: idOrNull(values.driverId),
    },
  };
}