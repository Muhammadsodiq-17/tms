import type { OrderStatus } from "@prisma/client";
import { fillTemplate } from "@/lib/i18n/auth-messages";
import type { AppMessageKey } from "@/lib/i18n/app-messages";
import type { AppLocale } from "@/lib/i18n/locales";
import { formatMoney, type CurrencyCode } from "@/lib/money";

export type Messages = Readonly<Record<AppMessageKey, string>>;
export type ErrorMessages = Readonly<Record<string, string>>;
export type Tone = "danger" | "warning" | "ok" | "muted";

const TONE_CLASSES: Readonly<Record<Tone, string>> = {
  danger: "border-red-600/40 bg-red-600/10 text-red-700 dark:text-red-300",
  warning: "border-amber-600/40 bg-amber-500/10 text-amber-800 dark:text-amber-300",
  ok: "border-emerald-600/40 bg-emerald-600/10 text-emerald-800 dark:text-emerald-300",
  muted: "border-line bg-bg text-muted",
};

export const toneClass = (tone: Tone): string => TONE_CLASSES[tone];

export const ORDER_STATUS_KEYS: Readonly<Record<OrderStatus, AppMessageKey>> = {
  NEW: "orderStatus.NEW",
  ASSIGNED: "orderStatus.ASSIGNED",
  LOADING: "orderStatus.LOADING",
  IN_TRANSIT: "orderStatus.IN_TRANSIT",
  DELIVERED: "orderStatus.DELIVERED",
  INVOICED: "orderStatus.INVOICED",
  PAID: "orderStatus.PAID",
  CANCELLED: "orderStatus.CANCELLED",
};

export function orderTone(status: OrderStatus): Tone {
  if (status === "PAID" || status === "DELIVERED") return "ok";
  if (status === "IN_TRANSIT" || status === "LOADING") return "warning";
  return "muted";
}

// ───────────── Plan usage ─────────────

export function usagePercent(used: number, max: number): number {
  if (max <= 0) return 100;
  return Math.min(100, Math.max(0, Math.round((used / max) * 100)));
}

// ───────────── Names, links, errors ─────────────

export function localizedName(
  item: { name: string; nameRu: string | null; nameEn: string | null },
  locale: AppLocale,
): string {
  if (locale === "ru" && item.nameRu !== null) return item.nameRu;
  if (locale === "en" && item.nameEn !== null) return item.nameEn;
  return item.name;
}

/** "/vehicles?q=01A&kindId=k1"; empty values and the default status are left out. */
export function buildListHref(basePath: string, params: Readonly<Record<string, string | null | undefined>>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === null || value === undefined || value === "") continue;
    if (key === "status" && value === "active") continue;
    search.set(key, value);
  }
  const text = search.toString();
  return text === "" ? basePath : `${basePath}?${text}`;
}

export interface ApiFailure {
  code: string;
  used?: number;
  max?: number;
  fields?: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseApiFailure(data: unknown): ApiFailure {
  if (!isRecord(data) || !isRecord(data.error)) return { code: "GENERIC" };
  const error = data.error;
  const failure: ApiFailure = { code: typeof error.code === "string" ? error.code : "GENERIC" };
  if (typeof error.used === "number") failure.used = error.used;
  if (typeof error.max === "number") failure.max = error.max;
  if (Array.isArray(error.issues)) {
    failure.fields = error.issues.flatMap((issue: unknown) =>
      isRecord(issue) && typeof issue.path === "string" && issue.path !== "" ? [issue.path] : [],
    );
  }
  return failure;
}

export function apiErrorText(errors: ErrorMessages, failure: ApiFailure): string {
  const key = `apiError.${failure.code}`;
  const template = Object.hasOwn(errors, key) ? errors[key] : errors["apiError.GENERIC"];
  return fillTemplate(template ?? "", {
    used: failure.used ?? 0,
    max: failure.max ?? 0,
    fields: failure.fields === undefined ? "" : failure.fields.join(", "),
  }).trim();
}

/** Only the error texts are sent to client components, which keeps the page payload small. */
export function pickErrorMessages(messages: Messages): Record<string, string> {
  const picked: Record<string, string> = {};
  for (const [key, value] of Object.entries(messages)) {
    if (key.startsWith("apiError.")) picked[key] = value;
  }
  return picked;
}

// ───────────── Badges ─────────────

export interface ExpiryLike {
  status: "none" | "ok" | "soon" | "expired";
  daysLeft: number | null;
  nextExpiresAt: Date | null;
}

export function expiryBadge(messages: Messages, expiry: ExpiryLike): { text: string; tone: Tone } | null {
  const days = expiry.daysLeft ?? 0;
  switch (expiry.status) {
    case "none":
      return null;
    case "expired":
      return { text: fillTemplate(messages["expiry.expired"], { days: Math.abs(days) }), tone: "danger" };
    case "soon":
      return days === 0
        ? { text: messages["expiry.today"], tone: "warning" }
        : { text: fillTemplate(messages["expiry.soon"], { days }), tone: "warning" };
    case "ok":
      return {
        text: fillTemplate(messages["expiry.ok"], { date: expiry.nextExpiresAt?.toISOString().slice(0, 10) ?? "" }),
        tone: "ok",
      };
  }
}

export interface DebtLineLike {
  currency: CurrencyCode;
  debtMinor: bigint;
}

/** One badge per currency; a negative balance is an advance (credit). Nothing owed gives a single "no debt" badge. */
export function debtBadges(
  messages: Messages,
  locale: AppLocale,
  lines: readonly DebtLineLike[],
): Array<{ text: string; tone: Tone }> {
  if (lines.length === 0) return [{ text: messages["debt.none"], tone: "ok" }];
  return lines.map((line) =>
    line.debtMinor > 0n
      ? { text: fillTemplate(messages["debt.owes"], { amount: formatMoney(line.debtMinor, line.currency, locale) }), tone: "danger" as const }
      : { text: fillTemplate(messages["debt.credit"], { amount: formatMoney(-line.debtMinor, line.currency, locale) }), tone: "ok" as const },
  );
}

// ───────────── Forms ─────────────

export type FieldKind = "text" | "tel" | "email" | "textarea" | "number" | "date" | "select";

export interface FormField {
  name: string;
  label: string;
  kind: FieldKind;
  required?: boolean;
  /** Number or select fields: an empty value is sent as null instead of being left out. */
  nullable?: boolean;
  step?: string;
  maxLength?: number;
  options?: ReadonlyArray<{ value: string; label: string }>;
}

export type FormValues = Record<string, string>;

export function emptyValues(fields: readonly FormField[]): FormValues {
  return Object.fromEntries(fields.map((field) => [field.name, ""]));
}

/**
 * Text, date, phone and email values are sent as typed (the server turns "" into null).
 * Numbers are sent as numbers; an unreadable number is sent as text so the server rejects it.
 */
export function fieldsToBody(fields: readonly FormField[], values: FormValues): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  for (const field of fields) {
    const raw = (values[field.name] ?? "").trim();
    if (field.kind === "number") {
      if (raw === "") {
        if (field.nullable === true) body[field.name] = null;
        continue;
      }
      const parsed = Number(raw);
      body[field.name] = Number.isFinite(parsed) ? parsed : raw;
    } else if (field.kind === "select") {
      if (raw === "") {
        if (field.nullable === true) body[field.name] = null;
        continue;
      }
      body[field.name] = raw;
    } else {
      body[field.name] = raw;
    }
  }
  return body;
}