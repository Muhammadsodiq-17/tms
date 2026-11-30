import { describe, expect, it } from "vitest";
import { createOrderSchema, parseOrderListParams, patchFields, updateOrderSchema } from "./schema";

const local = {
  type: "LOCAL", clientId: "client_1", cargoCategoryId: "cat_1", cargoDescription: "Konteyner", weightKg: 10_000,
  priceMinor: "150000000", currency: "UZS", originCity: "Toshkent", destinationCity: "Samarqand",
  plannedPickupAt: "2026-12-01T08:00:00Z", plannedDeliveryAt: "2026-12-02T08:00:00Z",
};
const international = { ...local, type: "INTERNATIONAL", destinationCountry: "kz", destinationCity: "Almaty", borderCrossing: "Gisht Kuprik", cmrNumber: "CMR-001" };
const issues = (input: unknown): string[] => {
  const result = createOrderSchema.safeParse(input);
  return result.success ? [] : result.error.issues.map((issue) => `${issue.path.map(String).join(".")}:${issue.message}`);
};

describe("LOCAL orders", () => {
  it("parse into typed fields with the Uzbek defaults", () => {
    const result = createOrderSchema.parse(local);
    expect(result).toMatchObject({ type: "LOCAL", originCountry: "UZ", destinationCountry: "UZ", priceMinor: 150_000_000n, volumeM3: null, borderCrossing: null, cmrNumber: null });
    expect(result.plannedPickupAt).toEqual(new Date("2026-12-01T08:00:00Z"));
  });

  it("refuse border, customs and CMR data and foreign countries", () => {
    expect(issues({ ...local, borderCrossing: "X", cmrNumber: "Y", customsNotes: "Z" })).toEqual(["borderCrossing:NOT_ALLOWED_FOR_LOCAL", "customsNotes:NOT_ALLOWED_FOR_LOCAL", "cmrNumber:NOT_ALLOWED_FOR_LOCAL"]);
    expect(issues({ ...local, destinationCountry: "KZ" })).toEqual(["destinationCountry:LOCAL_MUST_BE_UZ"]);
  });
});

describe("INTERNATIONAL orders", () => {
  it("need a destination country, a border crossing and a CMR number", () => {
    expect(createOrderSchema.parse(international)).toMatchObject({ destinationCountry: "KZ", borderCrossing: "Gisht Kuprik", cmrNumber: "CMR-001", customsNotes: null });
    const bare = { ...local, type: "INTERNATIONAL" };
    expect(issues(bare)).toEqual(expect.arrayContaining(["destinationCountry:REQUIRED", "borderCrossing:REQUIRED", "cmrNumber:REQUIRED"]));
    expect(issues({ ...international, borderCrossing: "" })).toEqual(["borderCrossing:REQUIRED"]);
  });

  it("need different countries", () => {
    expect(issues({ ...international, destinationCountry: "UZ" })).toEqual(["destinationCountry:SAME_COUNTRY"]);
  });
});

describe("shared rules", () => {
  it("reject delivery before pickup but accept the same instant", () => {
    expect(issues({ ...local, plannedDeliveryAt: "2026-11-30T00:00:00Z" })).toEqual(["plannedDeliveryAt:BEFORE_PICKUP"]);
    expect(issues({ ...local, plannedDeliveryAt: local.plannedPickupAt })).toEqual([]);
  });

  it.each([["0"], ["-5"], ["12.5"], ["abc"], [""], ["1".repeat(16)]])("reject the price %j", (price) => {
    expect(issues({ ...local, priceMinor: price })[0]).toContain("priceMinor");
  });

  it.each([{ weightKg: 0 }, { weightKg: 1.5 }, { volumeM3: 1.234 }, { currency: "GBP" }, { type: "OTHER" }, { plannedPickupAt: "01.12.2026" }, { originCity: "x" }])("reject %j", (change) => {
    expect(issues({ ...local, ...change })).not.toEqual([]);
  });

  it.each([{ companyId: "company_x" }, { status: "PAID" }, { vehicleId: "v1" }, { driverId: "d1" }, { number: "2026-000001" }])("never accept %j from a client", (extra) => {
    expect(issues({ ...local, ...extra })).not.toEqual([]);
  });
});

describe("update and list schemas", () => {
  it("accept a partial patch, never the type, and drop undefined keys", () => {
    expect(updateOrderSchema.safeParse({ notes: "x" }).success).toBe(true);
    expect(updateOrderSchema.safeParse({}).success).toBe(false);
    expect(updateOrderSchema.safeParse({ type: "INTERNATIONAL" }).success).toBe(false);
    expect(patchFields(updateOrderSchema.parse({ notes: "hello", weightKg: 5, priceMinor: "100" }))).toEqual({ notes: "hello", weightKg: 5, priceMinor: 100n });
  });

  it("parse list parameters, treat empty values as absent and reject bad ones", () => {
    const now = new Date("2026-12-01T00:00:00Z");
    expect(parseOrderListParams(new URLSearchParams("type=LOCAL&status=&q= abc &overdue=1&limit=10"), now)).toMatchObject({ type: "LOCAL", status: null, q: "abc", overdue: true, limit: 10, offset: 0, now });
    expect(() => parseOrderListParams(new URLSearchParams("status=WEIRD"), now)).toThrow();
    expect(() => parseOrderListParams(new URLSearchParams("limit=500"), now)).toThrow();
  });
});