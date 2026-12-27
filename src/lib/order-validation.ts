import type { AppLocale } from "./i18n/locales";

export const MIN_DATE = "2000-01-01T00:00";
export const MAX_DATE = "2100-12-31T23:59";

/** API field names that differ from the form's field names. */
const FORM_FIELD: Record<string, string> = {
  cargoDescription: "description",
  weightKg: "weight",
  volumeM3: "volume",
  priceMinor: "price",
  plannedPickupAt: "pickup",
  plannedDeliveryAt: "delivery",
  borderCrossing: "border",
  customsNotes: "customs",
  cmrNumber: "cmr",
};

const uz = {
  REQUIRED: "to'ldirilishi shart",
  INVALID: "noto'g'ri qiymat",
  INVALID_DATE: "sana noto'g'ri",
  DATE_OUT_OF_RANGE: "yil 2000–2100 oralig'ida bo'lishi kerak",
  BEFORE_PICKUP: "yuklash vaqtidan oldin bo'lishi mumkin emas",
  SAME_COUNTRY: "davlatlar har xil bo'lishi kerak",
  LOCAL_MUST_BE_UZ: "mahalliy buyurtmada O'zbekiston bo'lishi kerak",
  choose: "Davlatni tanlang",
};
export type OrderValidationText = Record<keyof typeof uz, string>;

export const orderValidationText: Record<AppLocale, OrderValidationText> = {
  uz,
  ru: {
    REQUIRED: "обязательное поле",
    INVALID: "неверное значение",
    INVALID_DATE: "неверная дата",
    DATE_OUT_OF_RANGE: "год должен быть от 2000 до 2100",
    BEFORE_PICKUP: "не может быть раньше загрузки",
    SAME_COUNTRY: "страны должны различаться",
    LOCAL_MUST_BE_UZ: "для местного заказа нужен Узбекистан",
    choose: "Выберите страну",
  },
  en: {
    REQUIRED: "is required",
    INVALID: "has an invalid value",
    INVALID_DATE: "is not a valid date",
    DATE_OUT_OF_RANGE: "must have a year between 2000 and 2100",
    BEFORE_PICKUP: "cannot be earlier than pickup",
    SAME_COUNTRY: "must differ from the loading country",
    LOCAL_MUST_BE_UZ: "must be Uzbekistan for a local order",
    choose: "Choose a country",
  },
};

export interface FieldIssue {
  field: string;
  code: keyof OrderValidationText;
}

function toCode(message: string): FieldIssue["code"] {
  return message !== "choose" && Object.hasOwn(uz, message) ? (message as FieldIssue["code"]) : "INVALID";
}

/** Reads { error: { issues: [{ path, message }] } }. An empty list means "not a field error". */
export function issuesFromApi(body: unknown): FieldIssue[] {
  const issues = (body as { error?: { issues?: unknown } } | null)?.error?.issues;
  if (!Array.isArray(issues)) return [];
  return (issues as Array<{ path?: unknown; message?: unknown }>).flatMap((issue) => {
    if (typeof issue.path !== "string" || issue.path === "") return [];
    return [{ field: FORM_FIELD[issue.path] ?? issue.path, code: toCode(String(issue.message)) }];
  });
}

/** Checks done before sending: empty required fields, then the dates. */
export function checkOrderForm(values: Record<string, string>, required: readonly string[]): FieldIssue[] {
  const issues: FieldIssue[] = required
    .filter((field) => (values[field] ?? "").trim() === "")
    .map((field) => ({ field, code: "REQUIRED" }));
  for (const field of ["pickup", "delivery"]) {
    const value = values[field] ?? "";
    if (value === "") continue;
    const year = Number(value.split("-")[0]);
    if (Number.isNaN(new Date(value).getTime())) issues.push({ field, code: "INVALID_DATE" });
    else if (year < 2000 || year > 2100) issues.push({ field, code: "DATE_OUT_OF_RANGE" });
  }
  const { pickup = "", delivery = "" } = values;
  const datesOk = !issues.some((issue) => issue.field === "pickup" || issue.field === "delivery");
  if (datesOk && new Date(delivery).getTime() < new Date(pickup).getTime()) {
    issues.push({ field: "delivery", code: "BEFORE_PICKUP" });
  }
  return issues;
}
