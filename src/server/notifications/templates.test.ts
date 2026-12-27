import { describe, expect, it } from "vitest";
import type { AppLocale } from "@/lib/i18n/locales";
import type { AnyEvent } from "./events";
import { pickLocale, renderCustomer, renderStaff } from "./templates";

const order = { orderId: "o1", orderNumber: "TMS-1001", originCity: "Toshkent", destinationCity: "Samarqand" };

const SAMPLES: AnyEvent[] = [
  { type: "ORDER_ASSIGNED", companyId: "c", payload: { ...order, driverUserId: "d", vehiclePlate: "01A111AA" } },
  { type: "ORDER_IN_TRANSIT", companyId: "c", payload: { ...order, trackUrl: "https://track.example.test/t/abc" } },
  { type: "ORDER_DELIVERED", companyId: "c", payload: order },
  { type: "DOCUMENT_EXPIRING", companyId: "c", payload: { documentId: "x", title: "Sugʻurta", expiresOn: "2026-12-20", daysLeft: 13 } },
  { type: "DOCUMENT_EXPIRING", companyId: "c", payload: { documentId: "x", title: "Sugʻurta", expiresOn: "2026-12-01", daysLeft: -6 } },
  {
    type: "MAINTENANCE_DUE",
    companyId: "c",
    payload: { vehicleId: "v", plate: "01A111AA", maintenanceType: "OIL", dueOn: "2026-12-15", dueKm: 120000 },
  },
  { type: "INVOICE_OVERDUE", companyId: "c", payload: { invoiceId: "i", number: "INV-7", clientName: "Mijoz", daysOverdue: 9 } },
  { type: "SUBSCRIPTION_ENDING", companyId: "c", payload: { endsOn: "2026-12-30", daysLeft: 23 } },
  { type: "PLAN_REQUEST_DECIDED", companyId: "c", payload: { approved: true, reason: null } },
  { type: "PLAN_REQUEST_DECIDED", companyId: "c", payload: { approved: false, reason: "No payment" } },
];

const LOCALES: AppLocale[] = ["uz", "ru", "en"];
const CYRILLIC = /[А-Яа-яЁё]/;

describe("template language choice", () => {
  it("falls back to Uzbek for anything unknown", () => {
    expect(pickLocale("ru")).toBe("ru");
    expect(pickLocale("en")).toBe("en");
    expect(pickLocale("uz")).toBe("uz");
    expect(pickLocale("de")).toBe("uz");
    expect(pickLocale(null)).toBe("uz");
    expect(pickLocale(undefined)).toBe("uz");
  });

  it("renders every event in every language", () => {
    for (const event of SAMPLES) {
      for (const locale of LOCALES) {
        const text = renderStaff(event, locale);
        expect(text.title.length, `${event.type} ${locale}`).toBeGreaterThan(0);
        expect(text.body.length, `${event.type} ${locale}`).toBeGreaterThan(0);
        expect(CYRILLIC.test(`${text.title}${text.body}`.replace(/Мijoz/g, ""))).toBe(locale === "ru");
      }
    }
  });

  it("uses the recipient's language", () => {
    const delivered = SAMPLES[2];
    expect(renderStaff(delivered, "uz").title).toBe("Buyurtma yetkazildi");
    expect(renderStaff(delivered, "ru").title).toBe("Заказ доставлен");
    expect(renderStaff(delivered, "en").title).toBe("Order delivered");
  });

  it("tells expired documents from expiring ones", () => {
    expect(renderStaff(SAMPLES[3], "en").title).toBe("Document expiring");
    expect(renderStaff(SAMPLES[4], "en").title).toBe("Document expired");
    expect(renderStaff(SAMPLES[4], "en").body).toContain("6 day(s) ago");
  });

  it("shows due date and odometer for maintenance", () => {
    expect(renderStaff(SAMPLES[5], "ru").body).toBe("01A111AA: замена масла (срок: 2026-12-15, пробег: 120000 км).");
  });
});

describe("customer text", () => {
  it("exists only for in transit and delivered", () => {
    const covered = SAMPLES.filter((event) => renderCustomer(event, "en") !== null).map((event) => event.type);
    expect(covered).toEqual(["ORDER_IN_TRANSIT", "ORDER_DELIVERED"]);
  });

  it("follows the customer's language and includes the tracking link", () => {
    const text = renderCustomer(SAMPLES[1], "ru") ?? "";
    expect(text).toContain("Груз TMS-1001");
    expect(text).toContain("https://track.example.test/t/abc");
    expect(renderCustomer(SAMPLES[2], "uz")).toBe("Yuk TMS-1001 yetkazildi: Samarqand.");
  });

  it("never contains internal prices, whatever the payload carries", () => {
    const withPrice = {
      type: "ORDER_IN_TRANSIT",
      companyId: "c",
      payload: { ...order, trackUrl: null, priceMinor: 987654321, price: "9 876 543,21", currency: "UZS", driverName: "Ali" },
    } as unknown as AnyEvent;
    for (const locale of LOCALES) {
      const text = renderCustomer(withPrice, locale) ?? "";
      expect(text).not.toMatch(/987654321|9 876 543|UZS|USD|EUR|RUB|so.m|сум|Ali/);
    }
  });

  it("drops a tracking link that is not an http(s) URL", () => {
    const unsafe = {
      type: "ORDER_IN_TRANSIT",
      companyId: "c",
      payload: { ...order, trackUrl: "javascript:alert(1)" },
    } as unknown as AnyEvent;
    expect(renderCustomer(unsafe, "en")).toBe("Shipment TMS-1001 is on the way: Toshkent → Samarqand.");
  });
});
