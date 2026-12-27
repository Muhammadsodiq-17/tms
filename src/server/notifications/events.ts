import type { MaintenanceType, PermissionArea, Role } from "@prisma/client";
import type { AppLocale } from "@/lib/i18n/locales";
import type { UserRecord } from "@/server/ports";

export const EVENT_TYPES = [
  "ORDER_ASSIGNED",
  "ORDER_IN_TRANSIT",
  "ORDER_DELIVERED",
  "DOCUMENT_EXPIRING",
  "MAINTENANCE_DUE",
  "INVOICE_OVERDUE",
  "SUBSCRIPTION_ENDING",
  "PLAN_REQUEST_DECIDED",
] as const;
export type EventType = (typeof EVENT_TYPES)[number];

export interface OrderPayload {
  orderId: string;
  orderNumber: string;
  originCity: string;
  destinationCity: string;
}

/** No money fields anywhere: notification texts never carry prices or amounts. */
export interface PayloadMap {
  ORDER_ASSIGNED: OrderPayload & { driverUserId: string; vehiclePlate: string };
  ORDER_IN_TRANSIT: OrderPayload & { trackUrl: string | null };
  ORDER_DELIVERED: OrderPayload;
  /** daysLeft is negative once the document has expired. */
  DOCUMENT_EXPIRING: { documentId: string; title: string; expiresOn: string; daysLeft: number };
  MAINTENANCE_DUE: {
    vehicleId: string;
    plate: string;
    maintenanceType: MaintenanceType;
    dueOn: string | null;
    dueKm: number | null;
  };
  INVOICE_OVERDUE: { invoiceId: string; number: string; clientName: string; daysOverdue: number };
  SUBSCRIPTION_ENDING: { endsOn: string; daysLeft: number };
  PLAN_REQUEST_DECIDED: { approved: boolean; reason: string | null };
}

export interface CustomerContact {
  phone: string;
  locale: AppLocale;
}

export interface EventOf<K extends EventType> {
  type: K;
  companyId: string;
  payload: PayloadMap[K];
  /** Only used by events that have a customer text (in transit, delivered). Ignored by the others. */
  customer?: CustomerContact;
}

export type AnyEvent = { [K in EventType]: EventOf<K> }[EventType];

export interface EventDef {
  /** The recipient's role must hold VIEW on this area in the permission matrix. */
  area: PermissionArea;
  roles: readonly Role[];
  customerSms: boolean;
}

export const EVENT_DEFS: Readonly<Record<EventType, EventDef>> = {
  ORDER_ASSIGNED: { area: "ORDERS", roles: [], customerSms: false },
  ORDER_IN_TRANSIT: { area: "ORDERS", roles: ["OWNER", "MANAGER", "DISPATCHER"], customerSms: true },
  ORDER_DELIVERED: { area: "ORDERS", roles: ["OWNER", "MANAGER", "DISPATCHER", "ACCOUNTANT"], customerSms: true },
  DOCUMENT_EXPIRING: { area: "DOCUMENTS", roles: ["OWNER", "MANAGER", "DISPATCHER"], customerSms: false },
  MAINTENANCE_DUE: { area: "VEHICLES", roles: ["OWNER", "MANAGER", "DISPATCHER"], customerSms: false },
  INVOICE_OVERDUE: { area: "FINANCE", roles: ["OWNER", "MANAGER", "ACCOUNTANT"], customerSms: false },
  SUBSCRIPTION_ENDING: { area: "SETTINGS", roles: ["OWNER"], customerSms: false },
  PLAN_REQUEST_DECIDED: { area: "SETTINGS", roles: ["OWNER"], customerSms: false },
};

export function orderIdOf(event: AnyEvent): string | null {
  switch (event.type) {
    case "ORDER_ASSIGNED":
    case "ORDER_IN_TRANSIT":
    case "ORDER_DELIVERED":
      return event.payload.orderId;
    default:
      return null;
  }
}

/** Active users of the event's company whose role is listed, plus the assigned driver. */
export function isRecipient(event: AnyEvent, user: Pick<UserRecord, "id" | "companyId" | "role" | "status">): boolean {
  if (user.companyId !== event.companyId || user.status !== "ACTIVE") return false;
  if (EVENT_DEFS[event.type].roles.includes(user.role)) return true;
  return event.type === "ORDER_ASSIGNED" && event.payload.driverUserId === user.id;
}

/** What is stored next to an in-app notification: ids only, never a tracking link. */
export function eventData(event: AnyEvent): Record<string, string | number | null> {
  switch (event.type) {
    case "ORDER_ASSIGNED":
    case "ORDER_IN_TRANSIT":
    case "ORDER_DELIVERED":
      return { orderId: event.payload.orderId, orderNumber: event.payload.orderNumber };
    case "DOCUMENT_EXPIRING":
      return { documentId: event.payload.documentId };
    case "MAINTENANCE_DUE":
      return { vehicleId: event.payload.vehicleId };
    case "INVOICE_OVERDUE":
      return { invoiceId: event.payload.invoiceId };
    case "SUBSCRIPTION_ENDING":
    case "PLAN_REQUEST_DECIDED":
      return {};
  }
}
