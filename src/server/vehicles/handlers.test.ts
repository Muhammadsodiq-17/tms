import { describe, expect, it } from "vitest";
import { createDomainWorld, DAY_MS, json, type DomainWorld } from "../../../tests/helpers/domain";

interface VehicleJson {
  id: string;
  plate: string;
  kindId: string;
  kind: { code: string; name: string };
  gpsDeviceId: string | null;
  isActive: boolean;
  capacityKg: number;
  expiry: { status: string; daysLeft: number | null };
}

interface ErrorJson {
  error: { code: string; used?: number; max?: number; resource?: string; upgrade?: boolean; planCode?: string };
}

async function setup() {
  const dw = createDomainWorld();
  const a = await dw.makeCompany("A", "+998900000001");
  const b = await dw.makeCompany("B", "+998900000002");
  const kindA = dw.addKind(a.companyId, "TRUCK");
  const kindB = dw.addKind(b.companyId, "TRUCK");
  return { dw, a, b, kindA, kindB };
}

const vehicleBody = (kindId: string, plate: string, extra: Record<string, unknown> = {}) => ({
  kindId,
  plate,
  capacityKg: 20_000,
  ...extra,
});
const create = (dw: DomainWorld, cookie: string, body: unknown) => dw.call("POST", "/api/vehicles", { cookie, body });
const errorCode = async (response: Response): Promise<string> => (await json<ErrorJson>(response)).error.code;

describe("plates", () => {
  it("stores the normalised plate however it is typed", async () => {
    const { dw, a, kindA } = await setup();
    const response = await create(dw, a.cookie, vehicleBody(kindA.id, "01 а 123 вс"));
    expect(response.status).toBe(201);
    expect((await json<{ vehicle: VehicleJson }>(response)).vehicle.plate).toBe("01A123BC");
  });

  it.each(["A1", "", "!!!", "x".repeat(40)])("rejects the invalid plate %j", async (plate) => {
    const { dw, a, kindA } = await setup();
    expect((await create(dw, a.cookie, vehicleBody(kindA.id, plate))).status).toBe(400);
  });

  it("keeps plates unique per company across spellings, not across companies", async () => {
    const { dw, a, b, kindA, kindB } = await setup();
    expect((await create(dw, a.cookie, vehicleBody(kindA.id, "01A123BC"))).status).toBe(201);
    const duplicate = await create(dw, a.cookie, vehicleBody(kindA.id, "01-a-123-bc"));
    expect(duplicate.status).toBe(409);
    expect(await errorCode(duplicate)).toBe("PLATE_IN_USE");
    expect((await create(dw, b.cookie, vehicleBody(kindB.id, "01A123BC"))).status).toBe(201);
  });

  it("checks uniqueness on update but lets a vehicle keep its own plate", async () => {
    const { dw, a, kindA } = await setup();
    const first = dw.addVehicle(a.companyId, kindA.id, "01A111AA");
    const second = dw.addVehicle(a.companyId, kindA.id, "01A222AA");
    const clash = await dw.call("PATCH", `/api/vehicles/${second.id}`, { cookie: a.cookie, body: { plate: "01 A 111 AA" } });
    expect(clash.status).toBe(409);
    const own = await dw.call("PATCH", `/api/vehicles/${first.id}`, { cookie: a.cookie, body: { plate: "01 a 111 aa" } });
    expect(own.status).toBe(200);
  });
});

describe("gpsDeviceId", () => {
  it("is unique per company, optional, and empty text means none", async () => {
    const { dw, a, b, kindA, kindB } = await setup();
    const first = await create(dw, a.cookie, vehicleBody(kindA.id, "01A111AA", { gpsDeviceId: "IMEI-1" }));
    expect(first.status).toBe(201);
    const duplicate = await create(dw, a.cookie, vehicleBody(kindA.id, "01A222AA", { gpsDeviceId: "IMEI-1" }));
    expect(duplicate.status).toBe(409);
    expect(await errorCode(duplicate)).toBe("GPS_DEVICE_IN_USE");
    expect((await create(dw, b.cookie, vehicleBody(kindB.id, "01A111AA", { gpsDeviceId: "IMEI-1" }))).status).toBe(201);

    const none = await create(dw, a.cookie, vehicleBody(kindA.id, "01A333AA", { gpsDeviceId: "" }));
    expect((await json<{ vehicle: VehicleJson }>(none)).vehicle.gpsDeviceId).toBeNull();
  });

  it("rejects ids with spaces", async () => {
    const { dw, a, kindA } = await setup();
    expect((await create(dw, a.cookie, vehicleBody(kindA.id, "01A111AA", { gpsDeviceId: "IMEI 1" }))).status).toBe(400);
  });
});

describe("kind", () => {
  it("must exist in the company, and a foreign kind looks like a missing one", async () => {
    const { dw, a, kindB } = await setup();
    const missing = await create(dw, a.cookie, vehicleBody("kind_missing", "01A111AA"));
    expect(missing.status).toBe(404);
    expect(await errorCode(missing)).toBe("KIND_NOT_FOUND");
    const foreign = await create(dw, a.cookie, vehicleBody(kindB.id, "01A111AA"));
    expect(foreign.status).toBe(404);
    expect(await errorCode(foreign)).toBe("KIND_NOT_FOUND");
  });

  it("cannot be an archived kind", async () => {
    const { dw, a } = await setup();
    const old = dw.addKind(a.companyId, "OLD", { isActive: false });
    const response = await create(dw, a.cookie, vehicleBody(old.id, "01A111AA"));
    expect(response.status).toBe(400);
    expect(await errorCode(response)).toBe("KIND_INACTIVE");
  });

  it("is validated again when a vehicle changes kind", async () => {
    const { dw, a, kindA, kindB } = await setup();
    const tanker = dw.addKind(a.companyId, "TANKER");
    const vehicle = dw.addVehicle(a.companyId, kindA.id, "01A111AA");
    const foreign = await dw.call("PATCH", `/api/vehicles/${vehicle.id}`, { cookie: a.cookie, body: { kindId: kindB.id } });
    expect(foreign.status).toBe(404);
    const ok = await dw.call("PATCH", `/api/vehicles/${vehicle.id}`, { cookie: a.cookie, body: { kindId: tanker.id } });
    expect(ok.status).toBe(200);
    expect((await json<{ vehicle: VehicleJson }>(ok)).vehicle.kind.code).toBe("TANKER");
  });
});

describe("validation", () => {
  it.each([
    [{ capacityKg: 0 }],
    [{ capacityKg: -5 }],
    [{ capacityKg: 10.5 }],
    [{ year: 1900 }],
    [{ year: 3000 }],
    [{ vin: "SHORT" }],
    [{ capacityVolumeM3: 1.234 }],
    [{ odometerKm: -1 }],
    [{ companyId: "company_other" }],
  ])("rejects %j", async (extra) => {
    const { dw, a, kindA } = await setup();
    expect((await create(dw, a.cookie, vehicleBody(kindA.id, "01A111AA", extra))).status).toBe(400);
  });

  it("requires a plate, a kind and a capacity", async () => {
    const { dw, a } = await setup();
    expect((await create(dw, a.cookie, { capacityKg: 1000 })).status).toBe(400);
  });

  it("accepts a full valid vehicle and fills defaults", async () => {
    const { dw, a, kindA } = await setup();
    const response = await create(
      dw,
      a.cookie,
      vehicleBody(kindA.id, "01A111AA", { make: "Volvo", model: "FH", year: 2020, vin: "1hgbh41jxmn109186", capacityVolumeM3: 82.5 }),
    );
    expect(response.status).toBe(201);
    const { vehicle } = await json<{ vehicle: VehicleJson & { vin: string; odometerKm: number; capacityVolumeM3: number } }>(response);
    expect(vehicle).toMatchObject({ vin: "1HGBH41JXMN109186", odometerKm: 0, capacityVolumeM3: 82.5, isActive: true });
  });
});

describe("plan limits", () => {
  it("stops at the plan limit with a clear upgrade error", async () => {
    const { dw, a, kindA } = await setup();
    for (const plate of ["01A111AA", "01A222AA", "01A333AA"]) {
      expect((await create(dw, a.cookie, vehicleBody(kindA.id, plate))).status).toBe(201);
    }
    const blocked = await create(dw, a.cookie, vehicleBody(kindA.id, "01A444AA"));
    expect(blocked.status).toBe(403);
    expect((await json<ErrorJson>(blocked)).error).toMatchObject({
      code: "PLAN_LIMIT_REACHED",
      resource: "vehicles",
      used: 3,
      max: 3,
      planCode: "TRIAL",
      upgrade: true,
    });
  });

  it("counts the limit per company", async () => {
    const { dw, a, b, kindA, kindB } = await setup();
    for (const plate of ["01A111AA", "01A222AA", "01A333AA"]) dw.addVehicle(a.companyId, kindA.id, plate);
    expect((await create(dw, a.cookie, vehicleBody(kindA.id, "01A444AA"))).status).toBe(403);
    expect((await create(dw, b.cookie, vehicleBody(kindB.id, "01A111AA"))).status).toBe(201);
  });

  it("lets an archived vehicle free its seat and blocks restoring it when full", async () => {
    const { dw, a, kindA } = await setup();
    const vehicles = ["01A111AA", "01A222AA", "01A333AA"].map((plate) => dw.addVehicle(a.companyId, kindA.id, plate));
    const first = vehicles[0];
    if (first === undefined) throw new Error("missing");
    expect((await dw.call("PATCH", `/api/vehicles/${first.id}`, { cookie: a.cookie, body: { isActive: false } })).status).toBe(200);
    expect((await create(dw, a.cookie, vehicleBody(kindA.id, "01A444AA"))).status).toBe(201);
    const restore = await dw.call("PATCH", `/api/vehicles/${first.id}`, { cookie: a.cookie, body: { isActive: true } });
    expect(restore.status).toBe(403);
    expect(await errorCode(restore)).toBe("PLAN_LIMIT_REACHED");
  });

  it("refuses to create vehicles after the trial has ended", async () => {
    const { dw, a, kindA } = await setup();
    dw.setPlan(a.companyId, undefined, { trialEndsAt: new Date(dw.deps.now().getTime() - 1000) });
    const response = await create(dw, a.cookie, vehicleBody(kindA.id, "01A111AA"));
    expect(response.status).toBe(403);
    expect(await errorCode(response)).toBe("SUBSCRIPTION_EXPIRED");
  });

  it("cannot be beaten by parallel requests", async () => {
    const { dw, a, kindA } = await setup();
    const plates = ["01A111AA", "01A222AA", "01A333AA", "01A444AA", "01A555AA"];
    const responses = await Promise.all(plates.map((plate) => create(dw, a.cookie, vehicleBody(kindA.id, plate))));
    const statuses = responses.map((response) => response.status).sort();
    expect(statuses).toEqual([201, 201, 201, 403, 403]);
    const list = await json<{ total: number }>(await dw.call("GET", "/api/vehicles", { cookie: a.cookie }));
    expect(list.total).toBe(3);
  });
});

describe("list and search", () => {
  it("searches by plate in any spelling, make and GPS id, and filters by kind and status", async () => {
    const { dw, a, kindA } = await setup();
    const tanker = dw.addKind(a.companyId, "TANKER");
    dw.addVehicle(a.companyId, kindA.id, "01A111AA", { make: "Volvo" });
    dw.addVehicle(a.companyId, tanker.id, "01B222BB", { make: "MAN", gpsDeviceId: "IMEI-77" });
    dw.addVehicle(a.companyId, kindA.id, "01C333CC", { isActive: false });
    const plates = async (query: string): Promise<string[]> =>
      (await json<{ items: VehicleJson[] }>(await dw.call("GET", `/api/vehicles${query}`, { cookie: a.cookie }))).items.map((v) => v.plate);

    expect(await plates("")).toEqual(["01A111AA", "01B222BB"]);
    expect(await plates("?q=01%20a%20111")).toEqual(["01A111AA"]);
    expect(await plates("?q=volvo")).toEqual(["01A111AA"]);
    expect(await plates("?q=imei-77")).toEqual(["01B222BB"]);
    expect(await plates(`?kindId=${tanker.id}`)).toEqual(["01B222BB"]);
    expect(await plates("?status=archived")).toEqual(["01C333CC"]);
    expect(await plates("?status=all")).toHaveLength(3);
    expect((await dw.call("GET", "/api/vehicles?kindId=a%20b", { cookie: a.cookie })).status).toBe(400);
  });

  it("pages results and reports the total", async () => {
    const { dw, a, kindA } = await setup();
    dw.setPlan(a.companyId, { code: "BIG", name: "Big", maxVehicles: 100, maxUsers: null }, { status: "ACTIVE", trialEndsAt: null });
    for (let index = 0; index < 5; index += 1) dw.addVehicle(a.companyId, kindA.id, `01A00${index}AA`);
    const page = await json<{ items: VehicleJson[]; total: number }>(await dw.call("GET", "/api/vehicles?limit=2&offset=2", { cookie: a.cookie }));
    expect(page.total).toBe(5);
    expect(page.items.map((v) => v.plate)).toEqual(["01A002AA", "01A003AA"]);
  });

  it("shows the document expiry badge data", async () => {
    const { dw, a, kindA } = await setup();
    const now = dw.deps.now();
    const soon = dw.addVehicle(a.companyId, kindA.id, "01A111AA");
    const expired = dw.addVehicle(a.companyId, kindA.id, "01A222AA");
    const fine = dw.addVehicle(a.companyId, kindA.id, "01A333AA");
    dw.addDocument(a.companyId, { vehicleId: soon.id, expiresAt: new Date(now.getTime() + 10 * DAY_MS) });
    dw.addDocument(a.companyId, { vehicleId: soon.id, expiresAt: new Date(now.getTime() + 200 * DAY_MS) });
    dw.addDocument(a.companyId, { vehicleId: expired.id, expiresAt: new Date(now.getTime() - 2 * DAY_MS) });
    dw.addDocument(a.companyId, { vehicleId: fine.id, expiresAt: new Date(now.getTime() + 200 * DAY_MS) });
    const list = await json<{ items: VehicleJson[] }>(await dw.call("GET", "/api/vehicles", { cookie: a.cookie }));
    const byPlate = (plate: string) => list.items.find((v) => v.plate === plate)?.expiry;
    expect(byPlate("01A111AA")).toMatchObject({ status: "soon", daysLeft: 10 });
    expect(byPlate("01A222AA")).toMatchObject({ status: "expired", daysLeft: -2 });
    expect(byPlate("01A333AA")).toMatchObject({ status: "ok" });
  });
});

describe("tenant isolation", () => {
  it("returns 404 for another company's vehicle on read, update and delete", async () => {
    const { dw, a, b, kindA } = await setup();
    const vehicle = dw.addVehicle(a.companyId, kindA.id, "01A111AA");
    for (const [method, body] of [["GET", undefined], ["PATCH", { notes: "hijack" }], ["DELETE", undefined]] as const) {
      expect((await dw.call(method, `/api/vehicles/${vehicle.id}`, { cookie: b.cookie, body })).status, method).toBe(404);
    }
    const list = await json<{ items: VehicleJson[]; total: number }>(await dw.call("GET", "/api/vehicles?status=all", { cookie: b.cookie }));
    expect(list).toEqual({ items: [], total: 0 });
    const own = await dw.call("GET", `/api/vehicles/${vehicle.id}`, { cookie: a.cookie });
    expect(own.status).toBe(200);
  });

  it("never takes the company from the body", async () => {
    const { dw, a, b, kindA } = await setup();
    const response = await create(dw, a.cookie, vehicleBody(kindA.id, "01A111AA", { companyId: b.companyId }));
    expect(response.status).toBe(400);
    const forB = await json<{ total: number }>(await dw.call("GET", "/api/vehicles", { cookie: b.cookie }));
    expect(forB.total).toBe(0);
  });
});

describe("delete", () => {
  it("deletes an unused vehicle, refuses a vehicle with history and reports unknown ids", async () => {
    const { dw, a, kindA } = await setup();
    const unused = dw.addVehicle(a.companyId, kindA.id, "01A111AA");
    const used = dw.addVehicle(a.companyId, kindA.id, "01A222AA");
    dw.markInUse(used.id);
    expect((await dw.call("DELETE", `/api/vehicles/${unused.id}`, { cookie: a.cookie })).status).toBe(200);
    const refused = await dw.call("DELETE", `/api/vehicles/${used.id}`, { cookie: a.cookie });
    expect(refused.status).toBe(409);
    expect(await errorCode(refused)).toBe("IN_USE");
    expect((await dw.call("DELETE", "/api/vehicles/missing_id", { cookie: a.cookie })).status).toBe(404);
  });
});