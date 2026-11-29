import { describe, expect, it } from "vitest";
import { createDomainWorld, DAY_MS, json, type DomainWorld } from "../../../tests/helpers/domain";

interface DriverJson {
  id: string;
  fullName: string;
  phone: string;
  licenseExpiresAt: string | null;
  hireDate: string | null;
  isActive: boolean;
  user: { id: string; fullName: string } | null;
  expiry: { status: string; daysLeft: number | null; nextExpiresAt: string | null };
}

async function setup() {
  const dw = createDomainWorld();
  const a = await dw.makeCompany("A", "+998900000001");
  const b = await dw.makeCompany("B", "+998900000002");
  return { dw, a, b };
}

const create = (dw: DomainWorld, cookie: string, body: unknown) => dw.call("POST", "/api/drivers", { cookie, body });
const driverBody = (extra: Record<string, unknown> = {}) => ({ fullName: "Ali Valiyev", phone: "90 123 45 67", ...extra });
const errorCode = async (response: Response): Promise<string> => (await json<{ error: { code: string } }>(response)).error.code;
const dayIso = (dw: DomainWorld, days: number): string => new Date(dw.deps.now().getTime() + days * DAY_MS).toISOString().slice(0, 10);

describe("create and validate", () => {
  it("normalises the phone and parses dates", async () => {
    const { dw, a } = await setup();
    const response = await create(dw, a.cookie, driverBody({ licenseNumber: "AB1234567", licenseExpiresAt: "2027-03-31", hireDate: "" }));
    expect(response.status).toBe(201);
    const { driver } = await json<{ driver: DriverJson }>(response);
    expect(driver).toMatchObject({ phone: "+998901234567", licenseExpiresAt: "2027-03-31", hireDate: null, isActive: true, user: null });
  });

  it.each([
    [{ fullName: "x" }],
    [{ phone: "nope" }],
    [{ phone: "" }],
    [{ licenseExpiresAt: "2027-02-30" }],
    [{ licenseExpiresAt: "31.03.2027" }],
    [{ companyId: "company_other" }],
  ])("rejects %j", async (extra) => {
    const { dw, a } = await setup();
    expect((await create(dw, a.cookie, driverBody(extra))).status).toBe(400);
  });

  it("keeps the phone unique per company only", async () => {
    const { dw, a, b } = await setup();
    expect((await create(dw, a.cookie, driverBody())).status).toBe(201);
    const duplicate = await create(dw, a.cookie, driverBody({ fullName: "Other Name" }));
    expect(duplicate.status).toBe(409);
    expect(await errorCode(duplicate)).toBe("PHONE_IN_USE");
    expect((await create(dw, b.cookie, driverBody())).status).toBe(201);
  });
});

describe("linking to a User with role DRIVER", () => {
  it("links a driver user of the same company", async () => {
    const { dw, a } = await setup();
    const login = await dw.login(a.companyId, "DRIVER", "+998905550001");
    const response = await create(dw, a.cookie, driverBody({ userId: login.userId }));
    expect(response.status).toBe(201);
    expect((await json<{ driver: DriverJson }>(response)).driver.user).toMatchObject({ id: login.userId });
  });

  it("refuses users that are not drivers", async () => {
    const { dw, a } = await setup();
    const staff = await dw.login(a.companyId, "STAFF", "+998905550002");
    const response = await create(dw, a.cookie, driverBody({ userId: staff.userId }));
    expect(response.status).toBe(400);
    expect(await errorCode(response)).toBe("USER_NOT_DRIVER");
  });

  it("treats a user of another company like a missing user", async () => {
    const { dw, a, b } = await setup();
    const foreign = await dw.login(b.companyId, "DRIVER", "+998905550003");
    const response = await create(dw, a.cookie, driverBody({ userId: foreign.userId }));
    expect(response.status).toBe(404);
    expect(await errorCode(response)).toBe("USER_NOT_FOUND");
    expect((await create(dw, a.cookie, driverBody({ userId: "user_missing" }))).status).toBe(404);
  });

  it("allows one driver profile per user and supports unlinking", async () => {
    const { dw, a } = await setup();
    const login = await dw.login(a.companyId, "DRIVER", "+998905550004");
    const first = await json<{ driver: DriverJson }>(await create(dw, a.cookie, driverBody({ userId: login.userId })));
    const clash = await create(dw, a.cookie, driverBody({ fullName: "Second Driver", phone: "+998907770000", userId: login.userId }));
    expect(clash.status).toBe(409);
    expect(await errorCode(clash)).toBe("USER_ALREADY_LINKED");

    const unlink = await dw.call("PATCH", `/api/drivers/${first.driver.id}`, { cookie: a.cookie, body: { userId: null } });
    expect((await json<{ driver: DriverJson }>(unlink)).driver.user).toBeNull();
    expect((await create(dw, a.cookie, driverBody({ fullName: "Second Driver", phone: "+998907770000", userId: login.userId }))).status).toBe(201);
  });

  it("links on update and keeps an existing link when the same user is sent again", async () => {
    const { dw, a } = await setup();
    const login = await dw.login(a.companyId, "DRIVER", "+998905550005");
    const driver = dw.addDriver(a.companyId, "Plain Driver", "+998906660000");
    const linked = await dw.call("PATCH", `/api/drivers/${driver.id}`, { cookie: a.cookie, body: { userId: login.userId } });
    expect(linked.status).toBe(200);
    const again = await dw.call("PATCH", `/api/drivers/${driver.id}`, { cookie: a.cookie, body: { userId: login.userId, notes: "same user" } });
    expect(again.status).toBe(200);
  });

  it("lists only unlinked, non-blocked driver users of the caller's company", async () => {
    const { dw, a, b } = await setup();
    const free = await dw.login(a.companyId, "DRIVER", "+998905550006");
    const taken = await dw.login(a.companyId, "DRIVER", "+998905550007");
    dw.addDriver(a.companyId, "Has Profile", "+998906660001", { userId: taken.userId });
    dw.world.addUser({ companyId: a.companyId, role: "DRIVER", phone: "+998905550008", status: "BLOCKED" });
    await dw.login(a.companyId, "STAFF", "+998905550009");
    await dw.login(b.companyId, "DRIVER", "+998905550010");
    const response = await json<{ items: Array<{ id: string }> }>(await dw.call("GET", "/api/drivers/linkable-users", { cookie: a.cookie }));
    expect(response.items.map((item) => item.id)).toEqual([free.userId]);
  });
});

describe("license and document expiry", () => {
  it("uses the earliest of the licence date and the document dates", async () => {
    const { dw, a } = await setup();
    const soonLicense = dw.addDriver(a.companyId, "Soon Licence", "+998906660002", { licenseExpiresAt: new Date(`${dayIso(dw, 10)}T00:00:00.000Z`) });
    const earlierDoc = dw.addDriver(a.companyId, "Earlier Doc", "+998906660003", { licenseExpiresAt: new Date(`${dayIso(dw, 200)}T00:00:00.000Z`) });
    const expired = dw.addDriver(a.companyId, "Expired", "+998906660004", { licenseExpiresAt: new Date(`${dayIso(dw, -3)}T00:00:00.000Z`) });
    const none = dw.addDriver(a.companyId, "No Dates", "+998906660005");
    dw.addDocument(a.companyId, { driverId: earlierDoc.id, expiresAt: new Date(dw.deps.now().getTime() + 5 * DAY_MS) });
    const list = await json<{ items: DriverJson[] }>(await dw.call("GET", "/api/drivers", { cookie: a.cookie }));
    const expiry = (id: string) => list.items.find((driver) => driver.id === id)?.expiry;
    expect(expiry(soonLicense.id)).toMatchObject({ status: "soon", daysLeft: 10 });
    expect(expiry(earlierDoc.id)).toMatchObject({ status: "soon", daysLeft: 5 });
    expect(expiry(expired.id)).toMatchObject({ status: "expired", daysLeft: -3 });
    expect(expiry(none.id)).toMatchObject({ status: "none", daysLeft: null, nextExpiresAt: null });
  });
});

describe("list, archive, delete", () => {
  it("searches by name, phone and licence number and filters archived drivers", async () => {
    const { dw, a } = await setup();
    dw.addDriver(a.companyId, "Anvar Karimov", "+998901110001", { licenseNumber: "AB111" });
    dw.addDriver(a.companyId, "Bobur Aliyev", "+998901110002");
    const old = dw.addDriver(a.companyId, "Old Driver", "+998901110003", { isActive: false });
    const names = async (query: string): Promise<string[]> =>
      (await json<{ items: DriverJson[] }>(await dw.call("GET", `/api/drivers${query}`, { cookie: a.cookie }))).items.map((d) => d.fullName);
    expect(await names("")).toEqual(["Anvar Karimov", "Bobur Aliyev"]);
    expect(await names("?q=bobur")).toEqual(["Bobur Aliyev"]);
    expect(await names("?q=110001")).toEqual(["Anvar Karimov"]);
    expect(await names("?q=ab111")).toEqual(["Anvar Karimov"]);
    expect(await names("?status=archived")).toEqual(["Old Driver"]);
    expect((await dw.call("PATCH", `/api/drivers/${old.id}`, { cookie: a.cookie, body: { isActive: true } })).status).toBe(200);
    expect(await names("")).toHaveLength(3);
  });

  it("deletes an unused driver and refuses one with history", async () => {
    const { dw, a } = await setup();
    const unused = dw.addDriver(a.companyId, "Unused Driver", "+998901110004");
    const used = dw.addDriver(a.companyId, "Used Driver", "+998901110005");
    dw.markInUse(used.id);
    expect((await dw.call("DELETE", `/api/drivers/${unused.id}`, { cookie: a.cookie })).status).toBe(200);
    const refused = await dw.call("DELETE", `/api/drivers/${used.id}`, { cookie: a.cookie });
    expect(refused.status).toBe(409);
    expect(await errorCode(refused)).toBe("IN_USE");
  });
});

describe("tenant isolation", () => {
  it("returns 404 for another company's driver on read, update and delete", async () => {
    const { dw, a, b } = await setup();
    const driver = dw.addDriver(a.companyId, "Company A Driver", "+998901110006");
    for (const [method, body] of [["GET", undefined], ["PATCH", { notes: "hijack" }], ["DELETE", undefined]] as const) {
      expect((await dw.call(method, `/api/drivers/${driver.id}`, { cookie: b.cookie, body })).status, method).toBe(404);
    }
    const list = await json<{ items: DriverJson[]; total: number }>(await dw.call("GET", "/api/drivers?status=all", { cookie: b.cookie }));
    expect(list).toEqual({ items: [], total: 0 });
    expect((await dw.call("GET", `/api/drivers/${driver.id}`, { cookie: a.cookie })).status).toBe(200);
  });

  it("cannot move a driver to another user of a foreign company through an update", async () => {
    const { dw, a, b } = await setup();
    const driver = dw.addDriver(a.companyId, "Company A Driver", "+998901110007");
    const foreign = await dw.login(b.companyId, "DRIVER", "+998905550011");
    const response = await dw.call("PATCH", `/api/drivers/${driver.id}`, { cookie: a.cookie, body: { userId: foreign.userId } });
    expect(response.status).toBe(404);
    expect(await errorCode(response)).toBe("USER_NOT_FOUND");
  });
});