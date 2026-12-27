import type { MaintenanceType } from "@prisma/client";
import type { AppLocale } from "@/lib/i18n/locales";
import type { AnyEvent, EventType, OrderPayload, PayloadMap } from "./events";

export interface Text {
  title: string;
  body: string;
}

type StaffTable = { [K in EventType]: (payload: PayloadMap[K]) => Text };

/** Anything that is not Russian or English is Uzbek. */
export function pickLocale(value: string | null | undefined): AppLocale {
  return value === "ru" || value === "en" ? value : "uz";
}

const MAINTENANCE_LABEL: Record<AppLocale, Record<MaintenanceType, string>> = {
  uz: { OIL: "moy almashtirish", TIRES: "shinalar", INSPECTION: "texnik koʻrik", REPAIR: "taʼmirlash", OTHER: "boshqa" },
  ru: { OIL: "замена масла", TIRES: "шины", INSPECTION: "техосмотр", REPAIR: "ремонт", OTHER: "прочее" },
  en: { OIL: "oil change", TIRES: "tires", INSPECTION: "inspection", REPAIR: "repair", OTHER: "other" },
};

const DUE_WORDS: Record<AppLocale, { due: string; odometer: string; km: string }> = {
  uz: { due: "muddat", odometer: "yurish", km: "km" },
  ru: { due: "срок", odometer: "пробег", km: "км" },
  en: { due: "due", odometer: "odometer", km: "km" },
};

function maintenanceBody(locale: AppLocale, payload: PayloadMap["MAINTENANCE_DUE"]): string {
  const words = DUE_WORDS[locale];
  const parts: string[] = [];
  if (payload.dueOn !== null) parts.push(`${words.due}: ${payload.dueOn}`);
  if (payload.dueKm !== null) parts.push(`${words.odometer}: ${payload.dueKm} ${words.km}`);
  const detail = parts.length === 0 ? "" : ` (${parts.join(", ")})`;
  return `${payload.plate}: ${MAINTENANCE_LABEL[locale][payload.maintenanceType]}${detail}.`;
}

const UZ: StaffTable = {
  ORDER_ASSIGNED: (p) => ({
    title: "Yangi buyurtma biriktirildi",
    body: `${p.orderNumber}: ${p.originCity} → ${p.destinationCity}. Transport: ${p.vehiclePlate}.`,
  }),
  ORDER_IN_TRANSIT: (p) => ({
    title: "Buyurtma yoʻlda",
    body: `${p.orderNumber} yoʻlga chiqdi: ${p.originCity} → ${p.destinationCity}.`,
  }),
  ORDER_DELIVERED: (p) => ({
    title: "Buyurtma yetkazildi",
    body: `${p.orderNumber} yetkazib berildi: ${p.destinationCity}.`,
  }),
  DOCUMENT_EXPIRING: (p) =>
    p.daysLeft >= 0
      ? { title: "Hujjat muddati tugamoqda", body: `"${p.title}" ${p.expiresOn} da tugaydi (${p.daysLeft} kun qoldi).` }
      : { title: "Hujjat muddati tugagan", body: `"${p.title}" ${p.expiresOn} da tugagan (${-p.daysLeft} kun oldin).` },
  MAINTENANCE_DUE: (p) => ({ title: "Texnik xizmat vaqti keldi", body: maintenanceBody("uz", p) }),
  INVOICE_OVERDUE: (p) => ({
    title: "Hisob-faktura muddati oʻtgan",
    body: `${p.number} (${p.clientName}): ${p.daysOverdue} kun kechikkan.`,
  }),
  SUBSCRIPTION_ENDING: (p) => ({
    title: "Obuna tugamoqda",
    body: `Obuna ${p.endsOn} da tugaydi (${p.daysLeft} kun qoldi).`,
  }),
  PLAN_REQUEST_DECIDED: (p) =>
    p.approved
      ? { title: "Tarif so'rovi tasdiqlandi", body: "O'zgarishlar faollashtirildi." }
      : { title: "Tarif so'rovi rad etildi", body: `Sabab: ${p.reason ?? "-"}` },
};

const RU: StaffTable = {
  ORDER_ASSIGNED: (p) => ({
    title: "Назначен новый заказ",
    body: `${p.orderNumber}: ${p.originCity} → ${p.destinationCity}. Транспорт: ${p.vehiclePlate}.`,
  }),
  ORDER_IN_TRANSIT: (p) => ({
    title: "Заказ в пути",
    body: `${p.orderNumber} выехал: ${p.originCity} → ${p.destinationCity}.`,
  }),
  ORDER_DELIVERED: (p) => ({
    title: "Заказ доставлен",
    body: `${p.orderNumber} доставлен: ${p.destinationCity}.`,
  }),
  DOCUMENT_EXPIRING: (p) =>
    p.daysLeft >= 0
      ? { title: "Истекает срок документа", body: `«${p.title}» действует до ${p.expiresOn} (осталось ${p.daysLeft} дн.).` }
      : { title: "Срок документа истёк", body: `«${p.title}» истёк ${p.expiresOn} (${-p.daysLeft} дн. назад).` },
  MAINTENANCE_DUE: (p) => ({ title: "Пора на техобслуживание", body: maintenanceBody("ru", p) }),
  INVOICE_OVERDUE: (p) => ({
    title: "Счёт просрочен",
    body: `${p.number} (${p.clientName}): просрочка ${p.daysOverdue} дн.`,
  }),
  SUBSCRIPTION_ENDING: (p) => ({
    title: "Подписка заканчивается",
    body: `Подписка действует до ${p.endsOn} (осталось ${p.daysLeft} дн.).`,
  }),
  PLAN_REQUEST_DECIDED: (p) =>
    p.approved
      ? { title: "Заявка на тариф одобрена", body: "Изменения вступили в силу." }
      : { title: "Заявка на тариф отклонена", body: `Причина: ${p.reason ?? "-"}` },
};

const EN: StaffTable = {
  ORDER_ASSIGNED: (p) => ({
    title: "New order assigned",
    body: `${p.orderNumber}: ${p.originCity} → ${p.destinationCity}. Vehicle: ${p.vehiclePlate}.`,
  }),
  ORDER_IN_TRANSIT: (p) => ({
    title: "Order in transit",
    body: `${p.orderNumber} is on the road: ${p.originCity} → ${p.destinationCity}.`,
  }),
  ORDER_DELIVERED: (p) => ({
    title: "Order delivered",
    body: `${p.orderNumber} was delivered to ${p.destinationCity}.`,
  }),
  DOCUMENT_EXPIRING: (p) =>
    p.daysLeft >= 0
      ? { title: "Document expiring", body: `"${p.title}" expires on ${p.expiresOn} (${p.daysLeft} day(s) left).` }
      : { title: "Document expired", body: `"${p.title}" expired on ${p.expiresOn} (${-p.daysLeft} day(s) ago).` },
  MAINTENANCE_DUE: (p) => ({ title: "Maintenance due", body: maintenanceBody("en", p) }),
  INVOICE_OVERDUE: (p) => ({
    title: "Invoice overdue",
    body: `${p.number} (${p.clientName}): ${p.daysOverdue} day(s) overdue.`,
  }),
  SUBSCRIPTION_ENDING: (p) => ({
    title: "Subscription ending",
    body: `Your subscription ends on ${p.endsOn} (${p.daysLeft} day(s) left).`,
  }),
  PLAN_REQUEST_DECIDED: (p) =>
    p.approved
      ? { title: "Plan request approved", body: "The changes are now active." }
      : { title: "Plan request rejected", body: `Reason: ${p.reason ?? "-"}` },
};

const STAFF: Readonly<Record<AppLocale, StaffTable>> = { uz: UZ, ru: RU, en: EN };

export function renderStaff(event: AnyEvent, locale: AppLocale): Text {
  const table = STAFF[locale];
  switch (event.type) {
    case "ORDER_ASSIGNED":
      return table.ORDER_ASSIGNED(event.payload);
    case "ORDER_IN_TRANSIT":
      return table.ORDER_IN_TRANSIT(event.payload);
    case "ORDER_DELIVERED":
      return table.ORDER_DELIVERED(event.payload);
    case "DOCUMENT_EXPIRING":
      return table.DOCUMENT_EXPIRING(event.payload);
    case "MAINTENANCE_DUE":
      return table.MAINTENANCE_DUE(event.payload);
    case "INVOICE_OVERDUE":
      return table.INVOICE_OVERDUE(event.payload);
    case "SUBSCRIPTION_ENDING":
      return table.SUBSCRIPTION_ENDING(event.payload);
    case "PLAN_REQUEST_DECIDED":
      return table.PLAN_REQUEST_DECIDED(event.payload);
  }
}

/** The only data a customer text can read. Prices, drivers and plates are not here on purpose. */
export interface CustomerFields {
  orderNumber: string;
  originCity: string;
  destinationCity: string;
  trackUrl: string | null;
}

const CUSTOMER: Record<AppLocale, { IN_TRANSIT: (f: CustomerFields) => string; DELIVERED: (f: CustomerFields) => string }> = {
  uz: {
    IN_TRANSIT: (f) =>
      `Yuk ${f.orderNumber} yoʻlda: ${f.originCity} → ${f.destinationCity}.${f.trackUrl === null ? "" : ` Kuzatish: ${f.trackUrl}`}`,
    DELIVERED: (f) => `Yuk ${f.orderNumber} yetkazildi: ${f.destinationCity}.`,
  },
  ru: {
    IN_TRANSIT: (f) =>
      `Груз ${f.orderNumber} в пути: ${f.originCity} → ${f.destinationCity}.${f.trackUrl === null ? "" : ` Отслеживание: ${f.trackUrl}`}`,
    DELIVERED: (f) => `Груз ${f.orderNumber} доставлен: ${f.destinationCity}.`,
  },
  en: {
    IN_TRANSIT: (f) =>
      `Shipment ${f.orderNumber} is on the way: ${f.originCity} → ${f.destinationCity}.${f.trackUrl === null ? "" : ` Track: ${f.trackUrl}`}`,
    DELIVERED: (f) => `Shipment ${f.orderNumber} was delivered to ${f.destinationCity}.`,
  },
};

function safeUrl(value: string | null): string | null {
  return value !== null && value.length <= 200 && /^https?:\/\/\S+$/.test(value) ? value : null;
}

function customerFields(payload: OrderPayload, trackUrl: string | null): CustomerFields {
  return {
    orderNumber: payload.orderNumber,
    originCity: payload.originCity,
    destinationCity: payload.destinationCity,
    trackUrl: safeUrl(trackUrl),
  };
}

/** Null for events that have no customer text. */
export function renderCustomer(event: AnyEvent, locale: AppLocale): string | null {
  switch (event.type) {
    case "ORDER_IN_TRANSIT":
      return CUSTOMER[locale].IN_TRANSIT(customerFields(event.payload, event.payload.trackUrl));
    case "ORDER_DELIVERED":
      return CUSTOMER[locale].DELIVERED(customerFields(event.payload, null));
    default:
      return null;
  }
}
