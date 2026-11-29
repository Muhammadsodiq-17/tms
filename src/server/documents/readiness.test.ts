import type { DocumentMode, DocumentType } from "@prisma/client";
import { describe, expect, it } from "vitest";
import type { SubjectDocument } from "@/server/compliance/ports";
import { createComplianceWorld } from "../../../tests/helpers/compliance";
import { DAY_MS } from "../../../tests/helpers/domain";
import { applyMode, checkReadiness, evaluateReadiness, findIssues, summarizeReadiness, type FindIssuesInput } from "./readiness";

const TODAY_UTC = Date.UTC(2026, 10, 25);
const NOW = new Date(TODAY_UTC + 12 * 3_600_000);
const day = (offset: number): Date => new Date(TODAY_UTC + offset * DAY_MS);
let counter = 0;

function doc(type: DocumentType, expiresAt: Date | null, extra: Partial<SubjectDocument> = {}): SubjectDocument {
  counter += 1;
  return { id: `doc_${counter}`, type, title: `${type} ${counter}`, expiresAt, required: false, ...extra };
}

const trip = (startOffset: number, endOffset: number) => ({
  start: new Date(day(startOffset).getTime() + 6 * 3_600_000),
  end: new Date(day(endOffset).getTime() + 20 * 3_600_000),
});

const vehicleInput = (documents: SubjectDocument[], overrides: Partial<FindIssuesInput> = {}): FindIssuesInput => ({
  subject: "vehicle",
  documents,
  requiredTypes: ["VEHICLE_REGISTRATION", "INSURANCE"],
  warnDays: 30,
  window: trip(2, 4),
  today: NOW,
  ...overrides,
});

const codes = (issues: ReadonlyArray<{ code: string }>): string[] => issues.map((issue) => issue.code);

describe("boundary dates (trip on days +2 to +4, warning window 30 days)", () => {
  it.each([
    [-1, "EXPIRED"],
    [0, "EXPIRES_BEFORE_TRIP_END"],
    [3, "EXPIRES_BEFORE_TRIP_END"],
    [4, "EXPIRING_SOON"],
    [30, "EXPIRING_SOON"],
    [31, null],
  ] as const)("a registration that expires on day %i", (offset, expected) => {
    const issues = findIssues(vehicleInput([doc("VEHICLE_REGISTRATION", day(offset)), doc("INSURANCE", day(200))]));
    expect(codes(issues)).toEqual(expected === null ? [] : [expected]);
  });

  it("is valid through its expiry day, whatever the time of day", () => {
    const late = new Date(TODAY_UTC + 23 * 3_600_000);
    const issues = findIssues(vehicleInput([doc("VEHICLE_REGISTRATION", day(0)), doc("INSURANCE", day(200))], { today: late, window: trip(0, 0) }));
    expect(codes(issues)).toEqual(["EXPIRING_SOON"]);
  });

  it("a one-day trip that ends on the expiry day is not 'expires before trip end'", () => {
    const issues = findIssues(vehicleInput([doc("VEHICLE_REGISTRATION", day(2)), doc("INSURANCE", day(200))], { window: trip(2, 2) }));
    expect(codes(issues)).toEqual(["EXPIRING_SOON"]);
  });

  it("handles a trip window that is already in the past", () => {
    const past = trip(-5, -3);
    expect(codes(findIssues(vehicleInput([doc("VEHICLE_REGISTRATION", day(-1)), doc("INSURANCE", day(200))], { window: past })))).toEqual(["EXPIRED"]);
    expect(codes(findIssues(vehicleInput([doc("VEHICLE_REGISTRATION", day(0)), doc("INSURANCE", day(200))], { window: past })))).toEqual(["EXPIRING_SOON"]);
  });

  it("uses the configured warning window", () => {
    const docs = [doc("VEHICLE_REGISTRATION", day(10)), doc("INSURANCE", day(200))];
    expect(codes(findIssues(vehicleInput(docs, { warnDays: 9 })))).toEqual([]);
    expect(codes(findIssues(vehicleInput(docs, { warnDays: 10 })))).toEqual(["EXPIRING_SOON"]);
  });
});

describe("missing and undated documents", () => {
  it("reports a missing required type and a document without an expiry date", () => {
    expect(codes(findIssues(vehicleInput([doc("VEHICLE_REGISTRATION", day(200))])))).toEqual(["MISSING"]);
    expect(codes(findIssues(vehicleInput([doc("VEHICLE_REGISTRATION", null), doc("INSURANCE", day(200))])))).toEqual(["NO_EXPIRY"]);
  });

  it("uses the document with the latest expiry date for a type, so a renewal replaces the old one", () => {
    const issues = findIssues(vehicleInput([doc("INSURANCE", day(-30)), doc("INSURANCE", day(90)), doc("VEHICLE_REGISTRATION", day(90))]));
    expect(issues).toEqual([]);
  });

  it("prefers a dated document over an undated one of the same type", () => {
    const issues = findIssues(vehicleInput([doc("INSURANCE", null), doc("INSURANCE", day(90)), doc("VEHICLE_REGISTRATION", day(90))]));
    expect(issues).toEqual([]);
    const onlyUndated = findIssues(vehicleInput([doc("INSURANCE", null), doc("VEHICLE_REGISTRATION", day(90))]));
    expect(codes(onlyUndated)).toEqual(["NO_EXPIRY"]);
  });

  it("ignores documents of types nobody requires", () => {
    expect(findIssues(vehicleInput([doc("OTHER", day(-10)), doc("VEHICLE_REGISTRATION", day(90)), doc("INSURANCE", day(90))]))).toEqual([]);
  });
});

describe("documents flagged required", () => {
  it("are checked on their own when their type is not in the required types", () => {
    const issues = findIssues(vehicleInput([doc("VEHICLE_REGISTRATION", day(90)), doc("INSURANCE", day(90)), doc("CUSTOMS", day(-1), { required: true })]));
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ code: "EXPIRED", documentType: "CUSTOMS" });
  });

  it("are superseded by the type rule, so an old flagged document does not block a renewal", () => {
    const issues = findIssues(
      vehicleInput([doc("INSURANCE", day(-30), { required: true }), doc("INSURANCE", day(90)), doc("VEHICLE_REGISTRATION", day(90))]),
    );
    expect(issues).toEqual([]);
  });

  it("are not required when not flagged", () => {
    expect(findIssues(vehicleInput([doc("VEHICLE_REGISTRATION", day(90)), doc("INSURANCE", day(90)), doc("CUSTOMS", day(-1))]))).toEqual([]);
  });
});

describe("drivers", () => {
  const driverInput = (overrides: Partial<FindIssuesInput> = {}): FindIssuesInput => ({
    subject: "driver",
    documents: [],
    requiredTypes: ["DRIVER_LICENSE", "VEHICLE_REGISTRATION", "INSURANCE"],
    warnDays: 30,
    window: trip(2, 4),
    today: NOW,
    ...overrides,
  });

  it("counts the licence date on the profile as a driver licence document", () => {
    expect(findIssues(driverInput({ licenseExpiresAt: day(100) }))).toEqual([]);
    expect(codes(findIssues(driverInput({ licenseExpiresAt: day(3) })))).toEqual(["EXPIRES_BEFORE_TRIP_END"]);
  });

  it("reports a missing licence and does not ask drivers for vehicle documents", () => {
    const issues = findIssues(driverInput());
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ code: "MISSING", documentType: "DRIVER_LICENSE" });
  });

  it("uses the latest of the profile date and the licence documents", () => {
    expect(findIssues(driverInput({ licenseExpiresAt: day(100), documents: [doc("DRIVER_LICENSE", day(-5))] }))).toEqual([]);
    expect(findIssues(driverInput({ licenseExpiresAt: day(-5), documents: [doc("DRIVER_LICENSE", day(100))] }))).toEqual([]);
  });

  it("does not ask vehicles for a driver licence", () => {
    const issues = findIssues(vehicleInput([doc("VEHICLE_REGISTRATION", day(90)), doc("INSURANCE", day(90))], { requiredTypes: ["DRIVER_LICENSE", "INSURANCE", "VEHICLE_REGISTRATION"] }));
    expect(issues).toEqual([]);
  });
});

describe("each mode", () => {
  // One required document for every issue code.
  const mixed = vehicleInput([
    doc("VEHICLE_REGISTRATION", null),
    doc("OTHER", day(-2), { required: true }),
    doc("CUSTOMS", day(2), { required: true }),
    doc("CONTRACT", day(10), { required: true }),
  ]);
  const ALL = ["NO_EXPIRY", "MISSING", "EXPIRED", "EXPIRES_BEFORE_TRIP_END", "EXPIRING_SOON"];

  it("produces one issue of every kind", () => {
    expect(codes(findIssues(mixed))).toEqual(ALL);
  });

  it.each([
    ["WARN_ONLY", [], ALL, true],
    ["BLOCK_EXPIRED", ["EXPIRED"], ["NO_EXPIRY", "MISSING", "EXPIRES_BEFORE_TRIP_END", "EXPIRING_SOON"], false],
    ["STRICT", ["NO_EXPIRY", "MISSING", "EXPIRED", "EXPIRES_BEFORE_TRIP_END"], ["EXPIRING_SOON"], false],
  ] as const)("%s", (mode, blocking, warnings, ready) => {
    const result = evaluateReadiness({ ...mixed, mode: mode as DocumentMode });
    expect(codes(result.blocking)).toEqual([...blocking]);
    expect(codes(result.warnings)).toEqual([...warnings]);
    expect(result.ready).toBe(ready);
    expect(result.blocking.every((issue) => issue.severity === "block")).toBe(true);
    expect(result.warnings.every((issue) => issue.severity === "warn")).toBe(true);
  });

  it("is ready with no warnings when everything is valid", () => {
    const result = evaluateReadiness({ ...vehicleInput([doc("VEHICLE_REGISTRATION", day(200)), doc("INSURANCE", day(200))]), mode: "STRICT" });
    expect(result).toEqual({ ready: true, warnings: [], blocking: [] });
  });

  it("reports dates and days left on every issue", () => {
    const result = applyMode("STRICT", findIssues(vehicleInput([doc("VEHICLE_REGISTRATION", day(-3)), doc("INSURANCE", day(200))])), NOW);
    expect(result.blocking[0]).toMatchObject({ code: "EXPIRED", expiresAt: day(-3).toISOString().slice(0, 10), daysLeft: -3 });
  });
});

describe("services", () => {
  async function setup() {
    const cw = createComplianceWorld();
    const a = await cw.makeCompany("A", "+998900000001");
    const b = await cw.makeCompany("B", "+998900000002");
    const ids = cw.seedDefaults(a.companyId);
    return { cw, a, b, ids };
  }

  it("checks a vehicle and a driver of the company and uses the policy mode", async () => {
    const { cw, a, ids } = await setup();
    const vehicle = cw.dw.addVehicle(a.companyId, ids.kindId("TRUCK"), "01A111AA");
    const driver = cw.dw.addDriver(a.companyId, "Driver One", "+998901110001", { licenseExpiresAt: day(-1) });
    cw.addDoc(a.companyId, { subject: "vehicle", ownerId: vehicle.id, type: "VEHICLE_REGISTRATION", expiresAt: day(90) });
    const window = trip(1, 2);

    cw.setPolicy(a.companyId, { mode: "WARN_ONLY" });
    const warnOnly = await checkReadiness(cw.deps, a.companyId, "vehicle", vehicle.id, window);
    expect(warnOnly.ready).toBe(true);
    expect(codes(warnOnly.warnings)).toEqual(["MISSING"]);

    cw.setPolicy(a.companyId, { mode: "STRICT" });
    expect((await checkReadiness(cw.deps, a.companyId, "vehicle", vehicle.id, window)).ready).toBe(false);
    const driverResult = await checkReadiness(cw.deps, a.companyId, "driver", driver.id, window);
    expect(codes(driverResult.blocking)).toEqual(["EXPIRED"]);
  });

  it("treats another company's vehicle or driver as missing", async () => {
    const { cw, a, b, ids } = await setup();
    const vehicle = cw.dw.addVehicle(a.companyId, ids.kindId("TRUCK"), "01A111AA");
    const driver = cw.dw.addDriver(a.companyId, "Driver One", "+998901110001");
    await expect(checkReadiness(cw.deps, b.companyId, "vehicle", vehicle.id, trip(1, 2))).rejects.toMatchObject({ status: 404, code: "VEHICLE_NOT_FOUND" });
    await expect(checkReadiness(cw.deps, b.companyId, "driver", driver.id, trip(1, 2))).rejects.toMatchObject({ status: 404, code: "DRIVER_NOT_FOUND" });
  });

  it("ignores deleted documents", async () => {
    const { cw, a, ids } = await setup();
    const vehicle = cw.dw.addVehicle(a.companyId, ids.kindId("TRUCK"), "01A111AA");
    cw.addDoc(a.companyId, { subject: "vehicle", ownerId: vehicle.id, type: "VEHICLE_REGISTRATION", expiresAt: day(90), deletedAt: day(-1) });
    cw.addDoc(a.companyId, { subject: "vehicle", ownerId: vehicle.id, type: "INSURANCE", expiresAt: day(90) });
    const result = await checkReadiness(cw.deps, a.companyId, "vehicle", vehicle.id, trip(1, 2));
    expect(codes(result.warnings)).toEqual(["MISSING"]);
  });

  it("counts ready, expired, missing and undated subjects of active records only", async () => {
    const { cw, a, b, ids } = await setup();
    const kind = ids.kindId("TRUCK");
    const add = (plate: string, docs: Array<[DocumentType, Date | null]>, extra = {}) => {
      const vehicle = cw.dw.addVehicle(a.companyId, kind, plate, extra);
      for (const [type, expiresAt] of docs) cw.addDoc(a.companyId, { subject: "vehicle", ownerId: vehicle.id, type, expiresAt });
    };
    add("01A111AA", [["VEHICLE_REGISTRATION", day(90)], ["INSURANCE", day(90)]]);
    add("01A222AA", [["VEHICLE_REGISTRATION", day(-4)]]);
    add("01A333AA", [["VEHICLE_REGISTRATION", day(90)], ["INSURANCE", null]]);
    add("01A444AA", [], { isActive: false });
    cw.dw.addDriver(a.companyId, "Ready Driver", "+998901110001", { licenseExpiresAt: day(90) });
    cw.dw.addDriver(a.companyId, "No Licence", "+998901110002");
    cw.dw.addDriver(a.companyId, "Archived", "+998901110003", { isActive: false });
    const otherKinds = cw.seedDefaults(b.companyId);
    cw.dw.addVehicle(b.companyId, otherKinds.kindId("TRUCK"), "99Z999ZZ");

    const summary = await summarizeReadiness(cw.deps, a.companyId);
    expect(summary.today).toBe(NOW.toISOString().slice(0, 10).replace(/-\d\d$/, "-25"));
    expect(summary.mode).toBe("WARN_ONLY");
    expect(summary.vehicles).toEqual({ total: 3, ready: 1, expired: 1, missing: 1, noExpiry: 1 });
    expect(summary.drivers).toEqual({ total: 2, ready: 1, expired: 0, missing: 1, noExpiry: 0 });
  });
});