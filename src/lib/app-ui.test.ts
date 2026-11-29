import { describe, expect, it } from "vitest";
import { clientFields, clientInitial, driverFields, driverInitial, vehicleFields, vehicleInitial } from "./app-fields";
import {
  apiErrorText,
  buildListHref,
  debtBadges,
  emptyValues,
  expiryBadge,
  fieldsToBody,
  localizedName,
  orderTone,
  parseApiFailure,
  pickErrorMessages,
  usagePercent,
  type FormField,
} from "./app-ui";
import { appMessages } from "./i18n/app-messages";

const uz = appMessages.uz;
const NBSP = "\u00A0";

describe("usagePercent", () => {
  it("clamps and handles a zero limit", () => {
    expect(usagePercent(0, 5)).toBe(0);
    expect(usagePercent(2, 5)).toBe(40);
    expect(usagePercent(9, 5)).toBe(100);
    expect(usagePercent(-1, 5)).toBe(0);
    expect(usagePercent(1, 0)).toBe(100);
  });
});

describe("localizedName and buildListHref", () => {
  const kind = { name: "Sisterna", nameRu: "Цистерна", nameEn: null };

  it("falls back to the base name when a translation is missing", () => {
    expect(localizedName(kind, "uz")).toBe("Sisterna");
    expect(localizedName(kind, "ru")).toBe("Цистерна");
    expect(localizedName(kind, "en")).toBe("Sisterna");
  });

  it("keeps only meaningful query parameters", () => {
    expect(buildListHref("/vehicles", { q: "01A", status: "active", kindId: "" })).toBe("/vehicles?q=01A");
    expect(buildListHref("/vehicles", { status: "archived", kindId: "k1" })).toBe("/vehicles?status=archived&kindId=k1");
    expect(buildListHref("/vehicles", {})).toBe("/vehicles");
    expect(buildListHref("/clients", { q: "a b&c" })).toBe("/clients?q=a+b%26c");
  });
});

describe("api errors", () => {
  const errors = pickErrorMessages(uz);

  it("sends only error texts to client components", () => {
    expect(Object.keys(errors).every((key) => key.startsWith("apiError."))).toBe(true);
    expect(Object.keys(errors).length).toBeGreaterThan(10);
  });

  it("reads a failure body and fills the placeholders", () => {
    const failure = parseApiFailure({ error: { code: "PLAN_LIMIT_REACHED", used: 3, max: 3, upgrade: true } });
    expect(apiErrorText(errors, failure)).toBe("Tarif limiti tugadi: 3/3. Tarifni yangilang.");
  });

  it("lists the invalid fields of a validation error", () => {
    const failure = parseApiFailure({
      error: { code: "VALIDATION_FAILED", issues: [{ path: "plate", message: "INVALID_PLATE" }, { path: "", message: "x" }] },
    });
    expect(failure.fields).toEqual(["plate"]);
    expect(apiErrorText(errors, failure)).toBe("Kiritilgan ma'lumotlarni tekshiring: plate");
  });

  it("falls back to the generic message for unknown or malformed bodies", () => {
    expect(apiErrorText(errors, parseApiFailure(null))).toBe(uz["apiError.GENERIC"]);
    expect(apiErrorText(errors, parseApiFailure({ error: { code: "SOMETHING_NEW" } }))).toBe(uz["apiError.GENERIC"]);
    expect(apiErrorText(errors, parseApiFailure({ error: {} }))).toBe(uz["apiError.GENERIC"]);
  });
});

describe("expiryBadge", () => {
  const date = new Date("2026-12-31T00:00:00.000Z");

  it("shows nothing without dates and a tone per state otherwise", () => {
    expect(expiryBadge(uz, { status: "none", daysLeft: null, nextExpiresAt: null })).toBeNull();
    expect(expiryBadge(uz, { status: "expired", daysLeft: -3, nextExpiresAt: date })).toEqual({ text: "Muddati o'tgan: 3 kun", tone: "danger" });
    expect(expiryBadge(uz, { status: "soon", daysLeft: 0, nextExpiresAt: date })).toEqual({ text: "Bugun tugaydi", tone: "warning" });
    expect(expiryBadge(uz, { status: "soon", daysLeft: 10, nextExpiresAt: date })).toEqual({ text: "10 kun qoldi", tone: "warning" });
    expect(expiryBadge(uz, { status: "ok", daysLeft: 90, nextExpiresAt: date })).toEqual({ text: "Hujjatlar muddati: 2026-12-31", tone: "ok" });
  });
});

describe("debtBadges", () => {
  it("shows one badge per currency, never mixing them", () => {
    const badges = debtBadges(uz, "uz", [
      { currency: "UZS", debtMinor: 60_000_000n },
      { currency: "USD", debtMinor: 75_000n },
    ]);
    expect(badges).toEqual([
      { text: `Qarz: 600${NBSP}000${NBSP}so'm`, tone: "danger" },
      { text: `Qarz: 750${NBSP}$`, tone: "danger" },
    ]);
  });

  it("shows an advance as credit and no lines as no debt", () => {
    expect(debtBadges(uz, "en", [{ currency: "USD", debtMinor: -12_550n }])).toEqual([{ text: `Credit: 125.50${NBSP}$`, tone: "ok" }]);
    expect(debtBadges(uz, "uz", [])).toEqual([{ text: "Qarz yo'q", tone: "ok" }]);
  });
});

describe("orderTone", () => {
  it("maps statuses to tones", () => {
    expect(orderTone("PAID")).toBe("ok");
    expect(orderTone("IN_TRANSIT")).toBe("warning");
    expect(orderTone("CANCELLED")).toBe("muted");
  });
});

describe("fieldsToBody", () => {
  const fields: FormField[] = [
    { name: "name", label: "Name", kind: "text" },
    { name: "year", label: "Year", kind: "number", nullable: true },
    { name: "capacity", label: "Capacity", kind: "number" },
    { name: "kindId", label: "Kind", kind: "select" },
    { name: "userId", label: "User", kind: "select", nullable: true },
    { name: "date", label: "Date", kind: "date" },
  ];

  it("converts numbers, nulls nullable blanks and omits other blanks", () => {
    expect(fieldsToBody(fields, { name: " Ali ", year: "", capacity: "", kindId: "", userId: "", date: "" })).toEqual({
      name: "Ali",
      year: null,
      userId: null,
      date: "",
    });
    expect(fieldsToBody(fields, { name: "x", year: "2020", capacity: "12500.5", kindId: "k1", userId: "u1", date: "2027-01-31" })).toEqual({
      name: "x",
      year: 2020,
      capacity: 12500.5,
      kindId: "k1",
      userId: "u1",
      date: "2027-01-31",
    });
  });

  it("sends an unreadable number as text so the server rejects it", () => {
    expect(fieldsToBody(fields, { capacity: "12abc" }).capacity).toBe("12abc");
  });

  it("builds empty form values", () => {
    expect(emptyValues(fields)).toEqual({ name: "", year: "", capacity: "", kindId: "", userId: "", date: "" });
  });
});

describe("form definitions", () => {
  it("builds client fields and initial values", () => {
    const fields = clientFields(uz);
    expect(fields.map((field) => field.name)).toEqual(["name", "legalName", "tin", "contactPerson", "phone", "email", "address", "city", "notes"]);
    expect(fields.find((field) => field.name === "name")?.required).toBe(true);
    const initial = clientInitial({
      id: "c1", companyId: "co", name: "Alpha", legalName: null, tin: "123", contactPerson: null, phone: "+998901234567",
      email: null, address: null, city: "Toshkent", country: "UZ", notes: null, isActive: true, createdAt: new Date(), updatedAt: new Date(),
    });
    expect(initial).toMatchObject({ name: "Alpha", legalName: "", tin: "123", city: "Toshkent" });
  });

  it("builds vehicle fields with localised kind options and stringified numbers", () => {
    const kinds = [{ id: "k1", name: "Sisterna", nameRu: "Цистерна", nameEn: "Tanker" }];
    expect(vehicleFields(uz, "ru", kinds).find((field) => field.name === "kindId")?.options).toEqual([{ value: "k1", label: "Цистерна" }]);
    const initial = vehicleInitial({
      id: "v1", companyId: "co", kindId: "k1", kind: { id: "k1", code: "TANKER", name: "Sisterna", nameRu: null, nameEn: null },
      plate: "01A123BC", make: "Volvo", model: null, year: 2020, vin: null, capacityKg: 20000, capacityVolumeM3: 82.5,
      odometerKm: 1200, gpsDeviceId: null, isActive: true, notes: null,
    });
    expect(initial).toMatchObject({ plate: "01A123BC", year: "2020", capacityKg: "20000", capacityVolumeM3: "82.5", odometerKm: "1200", model: "" });
  });

  it("builds driver fields with an empty option and ISO dates", () => {
    const options = driverFields(uz, [{ id: "u1", fullName: "Driver One", phone: "+998901110000" }]).find((field) => field.name === "userId")?.options;
    expect(options).toEqual([
      { value: "", label: "— biriktirilmagan —" },
      { value: "u1", label: "Driver One · +998901110000" },
    ]);
    const initial = driverInitial({
      id: "d1", companyId: "co", fullName: "Ali", phone: "+998901234567", licenseNumber: null,
      licenseExpiresAt: new Date("2027-03-31T00:00:00.000Z"), hireDate: null, userId: "u1", isActive: true, notes: null, user: null,
    });
    expect(initial).toMatchObject({ licenseExpiresAt: "2027-03-31", hireDate: "", userId: "u1", licenseNumber: "" });
  });
});