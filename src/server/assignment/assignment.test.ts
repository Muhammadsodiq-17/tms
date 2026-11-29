import type { DocumentMode, DocumentType } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { isDefaultAllowed, TENANT_ROLES } from "@/server/permissions/defaults";
import { createComplianceWorld, type ComplianceWorld } from "../../../tests/helpers/compliance";
import { DAY_MS, json } from "../../../tests/helpers/domain";
import { parseInstant } from "./handlers";
import { assertCanAssign, checkAssignment } from "./service";

const TODAY_UTC = Date.UTC(2026, 10, 25);
const day = (offset: number): Date => new Date(TODAY_UTC + offset * DAY_MS);
const iso = (offset: number): string => day(offset).toISOString().slice(0, 10);
const window = { start: day(1), end: day(3) };

interface CheckJson {
  ok?: boolean;
  check: {
    ok: boolean;
    cargo: { checked: boolean; allowed: boolean | null; reason: string | null };
    vehicle: { ready: boolean; warnings: Array<{ code: string }>; blocking: Array<{ code: string }> } | null;
    driver: { ready: boolean; warnings: Array<{ code: string }>; blocking: Array<{ code: string }> } | null;
  };
}
interface ErrorJson {
  error: { code: string; check?: CheckJson["check"] };
}

async function setup() {
  const cw = createComplianceWorld();
  const a = await cw.makeCompany("A", "+998900000001");
  const b = await cw.makeCompany("B", "+998900000002");
  const ids = cw.seedDefaults(a.companyId);
  const bIds = cw.seedDefaults(b.companyId);
  const fleet = (companyId: string, kindId: string, plate: string, docs: Array<[DocumentType, Date | null]>) => {
    const vehicle = cw.dw.addVehicle(companyId, kindId, plate);
    for (const [type, expiresAt] of docs) cw.addDoc(companyId, { subject: "vehicle", ownerId: vehicle.id, type, expiresAt });
    return vehicle;
  };
  const valid: Array<[DocumentType, Date | null]> = [["VEHICLE_REGISTRATION", day(300)], ["INSURANCE", day(300)]];
  const truck = fleet(a.companyId, ids.kindId("TRUCK"), "01A111AA", valid);
  const tanker = fleet(a.companyId, ids.kindId("TANKER"), "01B222BB", valid);
  const driver = cw.dw.addDriver(a.companyId, "Ready Driver", "+998901110001", { licenseExpiresAt: day(300) });
  return { cw, a, b, ids, bIds, truck, tanker, driver, fleet };
}

const post = (cw: ComplianceWorld, cookie: string | undefined, body: Record<string, unknown>) =>
  cw.call("POST", "/api/assignments/check", { cookie, body: { windowStart: iso(1), windowEnd: iso(3), ...body } });

describe("cargo compatibility is enforced by the API even if the UI hid the pair", () => {
  it("accepts a compatible pair", async () => {
    const { cw, a, ids, tanker, driver } = await setup();
    const response = await post(cw, a.cookie, { cargoCategoryId: ids.categoryId("FUEL"), vehicleId: tanker.id, driverId: driver.id });
    expect(response.status).toBe(200);
    const body = await json<CheckJson>(response);
    expect(body.check).toMatchObject({ ok: true, cargo: { checked: true, allowed: true, reason: "ALLOWED" }, vehicle: { ready: true }, driver: { ready: true } });
  });

  it("rejects fuel on a truck with 409", async () => {
    const { cw, a, ids, truck } = await setup();
    const response = await post(cw, a.cookie, { cargoCategoryId: ids.categoryId("FUEL"), vehicleId: truck.id });
    expect(response.status).toBe(409);
    const body = await json<ErrorJson>(response);
    expect(body.error.code).toBe("CARGO_VEHICLE_INCOMPATIBLE");
    expect(body.error.check?.cargo).toMatchObject({ allowed: false, reason: "NOT_ALLOWED" });
  });

  it("passes an unrestricted category on any vehicle", async () => {
    const { cw, a, ids, truck, tanker } = await setup();
    for (const vehicle of [truck, tanker]) {
      const response = await post(cw, a.cookie, { cargoCategoryId: ids.categoryId("OTHER"), vehicleId: vehicle.id });
      expect(response.status).toBe(200);
      expect((await json<CheckJson>(response)).check.cargo).toMatchObject({ allowed: true, reason: "UNRESTRICTED" });
    }
  });

  it("follows a changed matrix at once", async () => {
    const { cw, a, ids, truck } = await setup();
    const body = { cargoCategoryId: ids.categoryId("FUEL"), vehicleId: truck.id };
    expect((await post(cw, a.cookie, body)).status).toBe(409);
    await cw.call("PUT", "/api/cargo/rules", {
      cookie: a.cookie,
      body: { changes: [{ categoryId: ids.categoryId("FUEL"), kindId: ids.kindId("TRUCK"), allowed: true }] },
    });
    expect((await post(cw, a.cookie, body)).status).toBe(200);
  });

  it("does not check cargo fit when only a driver is given", async () => {
    const { cw, a, ids, driver } = await setup();
    const body = await json<CheckJson>(await post(cw, a.cookie, { cargoCategoryId: ids.categoryId("FUEL"), driverId: driver.id }));
    expect(body.check.cargo).toMatchObject({ checked: false, allowed: null });
    expect(body.check.vehicle).toBeNull();
  });
});

describe("both checks always run", () => {
  it("reports the cargo conflict and the document problem together", async () => {
    const { cw, a, ids, fleet } = await setup();
    cw.setPolicy(a.companyId, { mode: "BLOCK_EXPIRED" });
    const shaky = fleet(a.companyId, ids.kindId("TRUCK"), "01C333CC", [["VEHICLE_REGISTRATION", day(-3)], ["INSURANCE", day(300)]]);
    const response = await post(cw, a.cookie, { cargoCategoryId: ids.categoryId("FUEL"), vehicleId: shaky.id });
    expect(response.status).toBe(409);
    const { error } = await json<ErrorJson>(response);
    expect(error.code).toBe("CARGO_VEHICLE_INCOMPATIBLE");
    expect(error.check?.cargo.allowed).toBe(false);
    expect(error.check?.vehicle?.blocking.map((issue) => issue.code)).toEqual(["EXPIRED"]);
  });

  it("assertCanAssign and checkAssignment agree with the route", async () => {
    const { cw, a, ids, truck } = await setup();
    const input = { cargoCategoryId: ids.categoryId("FUEL"), vehicleId: truck.id, driverId: null, window };
    expect((await checkAssignment(cw.deps, a.companyId, input)).ok).toBe(false);
    await expect(assertCanAssign(cw.deps, a.companyId, input)).rejects.toMatchObject({ status: 409, code: "CARGO_VEHICLE_INCOMPATIBLE" });
    const fine = await assertCanAssign(cw.deps, a.companyId, { ...input, cargoCategoryId: ids.categoryId("GENERAL") });
    expect(fine.ok).toBe(true);
  });
});

describe("document modes", () => {
  const modes: DocumentMode[] = ["WARN_ONLY", "BLOCK_EXPIRED", "STRICT"];

  it.each([
    ["WARN_ONLY", 200],
    ["BLOCK_EXPIRED", 409],
    ["STRICT", 409],
  ] as const)("%s with an expired registration gives %i", async (mode, status) => {
    const { cw, a, ids, fleet } = await setup();
    cw.setPolicy(a.companyId, { mode });
    const vehicle = fleet(a.companyId, ids.kindId("TRUCK"), "01C333CC", [["VEHICLE_REGISTRATION", day(-3)], ["INSURANCE", day(300)]]);
    const response = await post(cw, a.cookie, { cargoCategoryId: ids.categoryId("GENERAL"), vehicleId: vehicle.id });
    expect(response.status).toBe(status);
    if (status === 200) {
      expect((await json<CheckJson>(response)).check.vehicle?.warnings.map((issue) => issue.code)).toEqual(["EXPIRED"]);
    } else {
      expect((await json<ErrorJson>(response)).error.code).toBe("DOCUMENTS_BLOCKED");
    }
  });

  it.each([
    ["WARN_ONLY", 200],
    ["BLOCK_EXPIRED", 200],
    ["STRICT", 409],
  ] as const)("%s with a missing insurance gives %i", async (mode, status) => {
    const { cw, a, ids, fleet } = await setup();
    cw.setPolicy(a.companyId, { mode });
    const vehicle = fleet(a.companyId, ids.kindId("TRUCK"), "01C333CC", [["VEHICLE_REGISTRATION", day(300)]]);
    const response = await post(cw, a.cookie, { cargoCategoryId: ids.categoryId("GENERAL"), vehicleId: vehicle.id });
    expect(response.status).toBe(status);
    if (status === 200) expect((await json<CheckJson>(response)).check.vehicle?.warnings.map((issue) => issue.code)).toEqual(["MISSING"]);
  });

  it.each([
    [2, "WARN_ONLY", 200],
    [2, "BLOCK_EXPIRED", 200],
    [2, "STRICT", 409],
    [3, "STRICT", 200],
    [4, "STRICT", 200],
  ] as const)("a registration expiring on day %i in %s mode gives %i for a trip ending on day 3", async (offset, mode, status) => {
    const { cw, a, ids, fleet } = await setup();
    cw.setPolicy(a.companyId, { mode });
    const vehicle = fleet(a.companyId, ids.kindId("TRUCK"), "01C333CC", [["VEHICLE_REGISTRATION", day(offset)], ["INSURANCE", day(300)]]);
    expect((await post(cw, a.cookie, { cargoCategoryId: ids.categoryId("GENERAL"), vehicleId: vehicle.id })).status).toBe(status);
  });

  it("checks the driver licence the same way", async () => {
    const { cw, a, ids } = await setup();
    const driver = cw.dw.addDriver(a.companyId, "Short Licence", "+998901110002", { licenseExpiresAt: day(2) });
    const outcomes: Record<string, number> = {};
    for (const mode of modes) {
      cw.setPolicy(a.companyId, { mode });
      outcomes[mode] = (await post(cw, a.cookie, { cargoCategoryId: ids.categoryId("GENERAL"), driverId: driver.id })).status;
    }
    expect(outcomes).toEqual({ WARN_ONLY: 200, BLOCK_EXPIRED: 200, STRICT: 409 });
  });
});

describe("validation", () => {
  it("rejects bad windows, bodies and unusable records", async () => {
    const { cw, a, ids, truck } = await setup();
    const category = ids.categoryId("GENERAL");
    const ok = { cargoCategoryId: category, vehicleId: truck.id };
    const backwards = await post(cw, a.cookie, { ...ok, windowStart: iso(3), windowEnd: iso(1) });
    expect(backwards.status).toBe(400);
    expect((await json<ErrorJson>(backwards)).error.code).toBe("INVALID_WINDOW");
    expect((await post(cw, a.cookie, { cargoCategoryId: category })).status).toBe(400);
    expect((await post(cw, a.cookie, { ...ok, windowStart: "31.12.2026" })).status).toBe(400);
    expect((await post(cw, a.cookie, { ...ok, companyId: "other" })).status).toBe(400);
    expect((await post(cw, a.cookie, { ...ok, cargoCategoryId: "cat_missing" })).status).toBe(404);

    cw.dw.world.users.get(a.ownerId);
    const archivedVehicle = cw.dw.addVehicle(a.companyId, ids.kindId("TRUCK"), "01D444DD", { isActive: false });
    expect((await json<ErrorJson>(await post(cw, a.cookie, { cargoCategoryId: category, vehicleId: archivedVehicle.id }))).error.code).toBe("VEHICLE_INACTIVE");
    const archivedDriver = cw.dw.addDriver(a.companyId, "Archived Driver", "+998901110009", { isActive: false });
    expect((await json<ErrorJson>(await post(cw, a.cookie, { cargoCategoryId: category, driverId: archivedDriver.id }))).error.code).toBe("DRIVER_INACTIVE");
    const archivedCategory = cw.addCategory(a.companyId, "OLD", { isActive: false });
    expect((await json<ErrorJson>(await post(cw, a.cookie, { cargoCategoryId: archivedCategory.id, vehicleId: truck.id }))).error.code).toBe("CATEGORY_INACTIVE");
  });

  it("accepts full ISO date-times and rejects impossible dates", () => {
    expect(parseInstant("2026-12-01")?.toISOString()).toBe("2026-12-01T00:00:00.000Z");
    expect(parseInstant("2026-12-01T08:30:00+05:00")?.toISOString()).toBe("2026-12-01T03:30:00.000Z");
    expect(parseInstant("2026-02-30")).toBeNull();
    expect(parseInstant("2026-12-01 08:30")).toBeNull();
    expect(parseInstant("tomorrow")).toBeNull();
  });
});

describe("permissions and tenant isolation", () => {
  it.each(TENANT_ROLES)("%s needs ORDERS EDIT", async (role) => {
    const { cw, a, ids, truck } = await setup();
    const index = TENANT_ROLES.indexOf(role);
    const cookie = role === "OWNER" ? a.cookie : (await cw.login(a.companyId, role, `+99890300000${index}`)).cookie;
    const response = await post(cw, cookie, { cargoCategoryId: ids.categoryId("GENERAL"), vehicleId: truck.id });
    expect(response.status).toBe(isDefaultAllowed(role, "ORDERS", "EDIT") ? 200 : 403);
  });

  it("answers 401 to anonymous callers", async () => {
    const { cw, ids, truck } = await setup();
    expect((await post(cw, undefined, { cargoCategoryId: ids.categoryId("GENERAL"), vehicleId: truck.id })).status).toBe(401);
  });

  it("company A cannot use company B's records, and B cannot use A's", async () => {
    const { cw, a, b, ids, bIds, truck, driver } = await setup();
    const bTruck = cw.dw.addVehicle(b.companyId, bIds.kindId("TRUCK"), "77B777BB");
    const aCategory = ids.categoryId("GENERAL");
    const bCategory = bIds.categoryId("GENERAL");

    const byB = (body: Record<string, unknown>) => post(cw, b.cookie, body);
    expect((await byB({ cargoCategoryId: bCategory, vehicleId: truck.id })).status).toBe(404);
    expect((await byB({ cargoCategoryId: bCategory, driverId: driver.id })).status).toBe(404);
    expect((await byB({ cargoCategoryId: aCategory, vehicleId: bTruck.id })).status).toBe(404);
    expect((await post(cw, a.cookie, { cargoCategoryId: aCategory, vehicleId: bTruck.id })).status).toBe(404);
    expect((await post(cw, a.cookie, { cargoCategoryId: bCategory, vehicleId: truck.id })).status).toBe(404);
    expect((await byB({ cargoCategoryId: bCategory, vehicleId: bTruck.id })).status).toBe(200);
  });
});