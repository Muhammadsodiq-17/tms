import { describe, expect, it } from "vitest";
import { createDomainWorld, json } from "../../../tests/helpers/domain";
import { deriveKindCode } from "./schema";

interface KindJson {
  id: string;
  code: string;
  name: string;
  nameRu: string | null;
  sortOrder: number;
  isActive: boolean;
}

async function setup() {
  const dw = createDomainWorld();
  const a = await dw.makeCompany("A", "+998900000001");
  const b = await dw.makeCompany("B", "+998900000002");
  return { dw, a, b };
}

const errorCode = async (response: Response): Promise<string> => (await json<{ error: { code: string } }>(response)).error.code;

describe("deriveKindCode", () => {
  it.each([
    ["Sovutgichli transport", "SOVUTGICHLI_TRANSPORT"],
    ["  Tanker 20t ", "TANKER_20T"],
    ["Şahar", "SAHAR"],
    ["Контейнеровоз", ""],
    ["!!", ""],
  ])("turns %j into %j", (name, code) => {
    expect(deriveKindCode(name)).toBe(code);
  });
});

describe("list", () => {
  it("returns only the caller's kinds, ordered, with a status filter", async () => {
    const { dw, a, b } = await setup();
    dw.addKind(a.companyId, "TRUCK", { name: "Truck", sortOrder: 2 });
    dw.addKind(a.companyId, "TANKER", { name: "Tanker", sortOrder: 1 });
    dw.addKind(a.companyId, "OLD", { name: "Old", isActive: false });
    dw.addKind(b.companyId, "SECRET", { name: "Secret B kind" });
    const codes = async (query: string): Promise<string[]> =>
      (await json<{ items: KindJson[] }>(await dw.call("GET", `/api/vehicle-kinds${query}`, { cookie: a.cookie }))).items.map((k) => k.code);
    expect(await codes("")).toEqual(["TANKER", "TRUCK"]);
    expect(await codes("?status=archived")).toEqual(["OLD"]);
    expect(await codes("?status=all")).toHaveLength(3);
  });
});

describe("create", () => {
  it("derives the code from the name and stores translations", async () => {
    const { dw, a } = await setup();
    const response = await dw.call("POST", "/api/vehicle-kinds", {
      cookie: a.cookie,
      body: { name: "Sovutgichli transport", nameRu: "Рефрижератор", nameEn: "" },
    });
    expect(response.status).toBe(201);
    const { kind } = await json<{ kind: KindJson & { nameEn: string | null } }>(response);
    expect(kind).toMatchObject({ code: "SOVUTGICHLI_TRANSPORT", nameRu: "Рефрижератор", nameEn: null, sortOrder: 100, isActive: true });
  });

  it("accepts an explicit code in lower case and rejects bad codes", async () => {
    const { dw, a } = await setup();
    const ok = await dw.call("POST", "/api/vehicle-kinds", { cookie: a.cookie, body: { name: "Tanker", code: "tanker_20" } });
    expect((await json<{ kind: KindJson }>(ok)).kind.code).toBe("TANKER_20");
    for (const code of ["1BAD", "A", "has space", "x".repeat(50)]) {
      expect((await dw.call("POST", "/api/vehicle-kinds", { cookie: a.cookie, body: { name: "Tanker", code } })).status, code).toBe(400);
    }
  });

  it("needs a Latin name or an explicit code", async () => {
    const { dw, a } = await setup();
    const response = await dw.call("POST", "/api/vehicle-kinds", { cookie: a.cookie, body: { name: "Контейнеровоз" } });
    expect(response.status).toBe(400);
    expect(await errorCode(response)).toBe("INVALID_CODE");
  });

  it("keeps codes unique per company only", async () => {
    const { dw, a, b } = await setup();
    const create = (cookie: string) => dw.call("POST", "/api/vehicle-kinds", { cookie, body: { name: "Tipper truck" } });
    expect((await create(a.cookie)).status).toBe(201);
    const duplicate = await create(a.cookie);
    expect(duplicate.status).toBe(409);
    expect(await errorCode(duplicate)).toBe("CODE_IN_USE");
    expect((await create(b.cookie)).status).toBe(201);
  });

  it("rejects unknown keys such as companyId", async () => {
    const { dw, a, b } = await setup();
    const response = await dw.call("POST", "/api/vehicle-kinds", { cookie: a.cookie, body: { name: "Tanker", companyId: b.companyId } });
    expect(response.status).toBe(400);
  });
});

describe("update and delete", () => {
  it("renames and archives a kind but never changes its code", async () => {
    const { dw, a } = await setup();
    const kind = dw.addKind(a.companyId, "TANKER", { name: "Tanker" });
    const renamed = await dw.call("PATCH", `/api/vehicle-kinds/${kind.id}`, { cookie: a.cookie, body: { name: "Big tanker", isActive: false } });
    expect(renamed.status).toBe(200);
    expect((await json<{ kind: KindJson }>(renamed)).kind).toMatchObject({ code: "TANKER", name: "Big tanker", isActive: false });
    expect((await dw.call("PATCH", `/api/vehicle-kinds/${kind.id}`, { cookie: a.cookie, body: { code: "OTHER_CODE" } })).status).toBe(400);
    expect((await dw.call("PATCH", `/api/vehicle-kinds/${kind.id}`, { cookie: a.cookie, body: {} })).status).toBe(400);
  });

  it("refuses to delete a kind that vehicles use and deletes an unused one", async () => {
    const { dw, a } = await setup();
    const used = dw.addKind(a.companyId, "TRUCK");
    dw.addVehicle(a.companyId, used.id, "01A111AA");
    const unused = dw.addKind(a.companyId, "TANKER");
    const refused = await dw.call("DELETE", `/api/vehicle-kinds/${used.id}`, { cookie: a.cookie });
    expect(refused.status).toBe(409);
    expect(await errorCode(refused)).toBe("IN_USE");
    expect((await dw.call("DELETE", `/api/vehicle-kinds/${unused.id}`, { cookie: a.cookie })).status).toBe(200);
  });

  it("returns 404 for another company's kind on update and delete (company A cannot write company B)", async () => {
    const { dw, a, b } = await setup();
    const kind = dw.addKind(a.companyId, "TRUCK", { name: "Truck" });
    expect((await dw.call("PATCH", `/api/vehicle-kinds/${kind.id}`, { cookie: b.cookie, body: { name: "Hijacked" } })).status).toBe(404);
    expect((await dw.call("DELETE", `/api/vehicle-kinds/${kind.id}`, { cookie: b.cookie })).status).toBe(404);
    const list = await json<{ items: KindJson[] }>(await dw.call("GET", "/api/vehicle-kinds", { cookie: a.cookie }));
    expect(list.items[0]).toMatchObject({ code: "TRUCK", name: "Truck" });
  });
});