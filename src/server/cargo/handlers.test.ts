import type { PermissionAction } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { isDefaultAllowed, TENANT_ROLES } from "@/server/permissions/defaults";
import { createComplianceWorld, type ComplianceWorld } from "../../../tests/helpers/compliance";
import { json } from "../../../tests/helpers/domain";

interface MatrixJson {
  changed?: number;
  categories: Array<{ id: string; code: string; companyId?: string; isUnrestricted: boolean }>;
  kinds: Array<{ id: string; code: string }>;
  cells: Array<{ categoryId: string; kindId: string; allowed: boolean }>;
}

const errorCode = async (response: Response): Promise<string> => (await json<{ error: { code: string } }>(response)).error.code;
const cellOf = (matrix: MatrixJson, categoryId: string, kindId: string): boolean | undefined =>
  matrix.cells.find((cell) => cell.categoryId === categoryId && cell.kindId === kindId)?.allowed;

async function twoCompanies() {
  const cw = createComplianceWorld();
  const a = await cw.makeCompany("A", "+998900000001");
  const b = await cw.makeCompany("B", "+998900000002");
  return { cw, a, b, aIds: cw.seedDefaults(a.companyId), bIds: cw.seedDefaults(b.companyId) };
}

describe("permissions follow the SETTINGS matrix", () => {
  it.each(TENANT_ROLES)("%s gets exactly what the matrix allows", async (role) => {
    const cw = createComplianceWorld();
    const index = TENANT_ROLES.indexOf(role);
    const owner = await cw.makeCompany(`Company ${role}`, `+99890100000${index}`);
    const ids = cw.seedDefaults(owner.companyId);
    const cookie = role === "OWNER" ? owner.cookie : (await cw.login(owner.companyId, role, `+99890200000${index}`)).cookie;
    const spare = cw.addCategory(owner.companyId, "SPARE");
    const expected = (action: PermissionAction, ok: number): number => (isDefaultAllowed(role, "SETTINGS", action) ? ok : 403);
    const change = { changes: [{ categoryId: ids.categoryId("GENERAL"), kindId: ids.kindId("TRUCK"), allowed: false }] };

    expect((await cw.call("GET", "/api/cargo/rules", { cookie })).status, "read matrix").toBe(expected("VIEW", 200));
    expect((await cw.call("PUT", "/api/cargo/rules", { cookie, body: change })).status, "update matrix").toBe(expected("EDIT", 200));
    expect((await cw.call("GET", "/api/cargo/categories", { cookie })).status, "list categories").toBe(expected("VIEW", 200));
    expect((await cw.call("POST", "/api/cargo/categories", { cookie, body: { name: "Special cargo" } })).status, "create category").toBe(expected("EDIT", 201));
    expect((await cw.call("PATCH", `/api/cargo/categories/${spare.id}`, { cookie, body: { sortOrder: 5 } })).status, "update category").toBe(expected("EDIT", 200));
    expect((await cw.call("DELETE", `/api/cargo/categories/${spare.id}`, { cookie })).status, "delete category").toBe(expected("DELETE", 200));
  });

  it("answers 401 to anonymous callers", async () => {
    const { cw, aIds } = await twoCompanies();
    const category = aIds.categoryId("FUEL");
    expect((await cw.call("GET", "/api/cargo/rules")).status).toBe(401);
    expect((await cw.call("PUT", "/api/cargo/rules", { body: { reset: "defaults" } })).status).toBe(401);
    expect((await cw.call("GET", "/api/cargo/categories")).status).toBe(401);
    expect((await cw.call("POST", "/api/cargo/categories", { body: { name: "Anonymous" } })).status).toBe(401);
    expect((await cw.call("PATCH", `/api/cargo/categories/${category}`, { body: { sortOrder: 1 } })).status).toBe(401);
    expect((await cw.call("DELETE", `/api/cargo/categories/${category}`)).status).toBe(401);
  });

  it("follows a changed matrix at once", async () => {
    const { cw, a } = await twoCompanies();
    const manager = await cw.login(a.companyId, "MANAGER", "+998900000010");
    const body = { reset: "defaults" };
    expect((await cw.call("PUT", "/api/cargo/rules", { cookie: manager.cookie, body })).status).toBe(403);
    const cell = cw.dw.world.permissionCells.get(a.companyId)?.find((c) => c.role === "MANAGER" && c.area === "SETTINGS" && c.action === "EDIT");
    if (cell === undefined) throw new Error("cell missing");
    cell.allowed = true;
    await cw.dw.world.deps.engine.invalidate(a.companyId);
    expect((await cw.call("PUT", "/api/cargo/rules", { cookie: manager.cookie, body })).status).toBe(200);
  });
});

describe("matrix routes", () => {
  it("reads the whole grid", async () => {
    const { cw, a } = await twoCompanies();
    const matrix = await json<MatrixJson>(await cw.call("GET", "/api/cargo/rules", { cookie: a.cookie }));
    expect(matrix.categories).toHaveLength(9);
    expect(matrix.kinds).toHaveLength(8);
    expect(matrix.cells).toHaveLength(64);
  });

  it("updates a cell, returns the new matrix and audits the change", async () => {
    const { cw, a, aIds } = await twoCompanies();
    const categoryId = aIds.categoryId("FUEL");
    const kindId = aIds.kindId("TRUCK");
    const response = await cw.call("PUT", "/api/cargo/rules", { cookie: a.cookie, body: { changes: [{ categoryId, kindId, allowed: true }] } });
    expect(response.status).toBe(200);
    const body = await json<{ changed: number; matrix: MatrixJson }>(response);
    expect(body.changed).toBe(1);
    expect(cellOf(body.matrix, categoryId, kindId)).toBe(true);
    expect(cw.dw.world.auditLog.at(-1)).toMatchObject({ companyId: a.companyId, actorId: a.ownerId, action: "cargo.rules.update" });
  });

  it("resets to the defaults", async () => {
    const { cw, a, aIds } = await twoCompanies();
    const categoryId = aIds.categoryId("FUEL");
    const kindId = aIds.kindId("TRUCK");
    await cw.call("PUT", "/api/cargo/rules", { cookie: a.cookie, body: { changes: [{ categoryId, kindId, allowed: true }] } });
    const response = await cw.call("PUT", "/api/cargo/rules", { cookie: a.cookie, body: { reset: "defaults" } });
    const body = await json<{ changed: number; matrix: MatrixJson }>(response);
    expect(body.changed).toBe(1);
    expect(cellOf(body.matrix, categoryId, kindId)).toBe(false);
    expect(cw.dw.world.auditLog.at(-1)).toMatchObject({ action: "cargo.rules.reset" });
  });

  it("refuses a change to an unrestricted category", async () => {
    const { cw, a, aIds } = await twoCompanies();
    const response = await cw.call("PUT", "/api/cargo/rules", {
      cookie: a.cookie,
      body: { changes: [{ categoryId: aIds.categoryId("OTHER"), kindId: aIds.kindId("TRUCK"), allowed: false }] },
    });
    expect(response.status).toBe(400);
    expect(await errorCode(response)).toBe("CATEGORY_UNRESTRICTED");
  });

  it.each([
    [{}],
    [{ changes: [] }],
    [{ changes: [{ categoryId: "c", kindId: "k", allowed: "yes" }] }],
    [{ changes: [{ categoryId: "c", kindId: "k", allowed: true, companyId: "other" }] }],
    [{ reset: "other" }],
    [{ reset: "defaults", changes: [{ categoryId: "c", kindId: "k", allowed: true }] }],
    [{ changes: [{ categoryId: "a b", kindId: "k", allowed: true }] }],
  ])("rejects the invalid body %j", async (body) => {
    const { cw, a } = await twoCompanies();
    expect((await cw.call("PUT", "/api/cargo/rules", { cookie: a.cookie, body })).status).toBe(400);
    expect(cw.dw.world.auditLog).toHaveLength(0);
  });

  it("rejects a foreign origin", async () => {
    const { cw, a } = await twoCompanies();
    const response = await cw.call("PUT", "/api/cargo/rules", { cookie: a.cookie, body: { reset: "defaults" }, origin: "https://evil.example" });
    expect(response.status).toBe(403);
  });
});

describe("tenant isolation", () => {
  it("company A cannot read company B", async () => {
    const { cw, a, b, aIds, bIds } = await twoCompanies();
    const forB = await json<MatrixJson>(await cw.call("GET", "/api/cargo/rules", { cookie: b.cookie }));
    const bCategoryIds = new Set(["FUEL", "OTHER", "GENERAL"].map((code) => bIds.categoryId(code)));
    expect(forB.categories.every((category) => category.companyId === b.companyId)).toBe(true);
    expect(forB.categories.some((category) => category.id === aIds.categoryId("FUEL"))).toBe(false);
    expect(forB.categories.some((category) => bCategoryIds.has(category.id))).toBe(true);
    const list = await json<{ items: Array<{ id: string }> }>(await cw.call("GET", "/api/cargo/categories?status=all", { cookie: b.cookie }));
    expect(list.items.some((item) => item.id === aIds.categoryId("FUEL"))).toBe(false);
    void a;
  });

  it("company A cannot write company B", async () => {
    const { cw, a, b, aIds, bIds } = await twoCompanies();
    const aCategory = aIds.categoryId("FUEL");
    const aKind = aIds.kindId("TANKER");
    const foreignCategory = await cw.call("PUT", "/api/cargo/rules", { cookie: b.cookie, body: { changes: [{ categoryId: aCategory, kindId: bIds.kindId("TANKER"), allowed: false }] } });
    expect(foreignCategory.status).toBe(404);
    expect(await errorCode(foreignCategory)).toBe("CATEGORY_NOT_FOUND");
    const foreignKind = await cw.call("PUT", "/api/cargo/rules", { cookie: b.cookie, body: { changes: [{ categoryId: bIds.categoryId("FUEL"), kindId: aKind, allowed: true }] } });
    expect(foreignKind.status).toBe(404);
    expect(await errorCode(foreignKind)).toBe("KIND_NOT_FOUND");
    expect((await cw.call("PATCH", `/api/cargo/categories/${aCategory}`, { cookie: b.cookie, body: { isActive: false } })).status).toBe(404);
    expect((await cw.call("DELETE", `/api/cargo/categories/${aCategory}`, { cookie: b.cookie })).status).toBe(404);

    const forA = await json<MatrixJson>(await cw.call("GET", "/api/cargo/rules", { cookie: a.cookie }));
    expect(cellOf(forA, aCategory, aKind)).toBe(true);
    expect(forA.categories.find((category) => category.id === aCategory)).toMatchObject({ code: "FUEL" });
  });

  it("a reset by B leaves A's customised rules alone", async () => {
    const { cw, a, b, aIds } = await twoCompanies();
    const categoryId = aIds.categoryId("FUEL");
    const kindId = aIds.kindId("TRUCK");
    await cw.call("PUT", "/api/cargo/rules", { cookie: a.cookie, body: { changes: [{ categoryId, kindId, allowed: true }] } });
    await cw.call("PUT", "/api/cargo/rules", { cookie: b.cookie, body: { reset: "defaults" } });
    const forA = await json<MatrixJson>(await cw.call("GET", "/api/cargo/rules", { cookie: a.cookie }));
    expect(cellOf(forA, categoryId, kindId)).toBe(true);
  });
});

describe("categories", () => {
  async function owner() {
    const cw: ComplianceWorld = createComplianceWorld();
    const a = await cw.makeCompany("A", "+998900000001");
    return { cw, a };
  }

  it("creates a category with a derived code and starts with no rules", async () => {
    const { cw, a } = await owner();
    const kind = cw.dw.addKind(a.companyId, "TRUCK");
    const response = await cw.call("POST", "/api/cargo/categories", { cookie: a.cookie, body: { name: "Special cargo", nameRu: "Особый груз" } });
    expect(response.status).toBe(201);
    const { category } = await json<{ category: { id: string; code: string; nameRu: string; isUnrestricted: boolean } }>(response);
    expect(category).toMatchObject({ code: "SPECIAL_CARGO", nameRu: "Особый груз", isUnrestricted: false });
    expect(cw.hasRule(category.id, kind.id)).toBe(false);
    expect(cw.dw.world.auditLog.at(-1)).toMatchObject({ action: "cargo.category.create", entityId: category.id });
  });

  it("creates an unrestricted category", async () => {
    const { cw, a } = await owner();
    const response = await cw.call("POST", "/api/cargo/categories", { cookie: a.cookie, body: { name: "Anything", isUnrestricted: true, code: "anything" } });
    expect((await json<{ category: { code: string; isUnrestricted: boolean } }>(response)).category).toMatchObject({ code: "ANYTHING", isUnrestricted: true });
  });

  it("keeps codes unique per company and rejects bad bodies", async () => {
    const { cw, a } = await owner();
    const create = (body: unknown) => cw.call("POST", "/api/cargo/categories", { cookie: a.cookie, body });
    expect((await create({ name: "Special cargo" })).status).toBe(201);
    const duplicate = await create({ name: "Special cargo" });
    expect(duplicate.status).toBe(409);
    expect(await errorCode(duplicate)).toBe("CODE_IN_USE");
    expect((await create({ name: "Контейнеры" })).status).toBe(400);
    expect((await create({ name: "x" })).status).toBe(400);
    expect((await create({ name: "Valid name", companyId: "other" })).status).toBe(400);
    expect((await create({ name: "Valid name", code: "1bad" })).status).toBe(400);
  });

  it("updates and audits, never changes the code, and rejects an empty patch", async () => {
    const { cw, a } = await owner();
    const category = cw.addCategory(a.companyId, "SPECIAL", { name: "Special" });
    const response = await cw.call("PATCH", `/api/cargo/categories/${category.id}`, { cookie: a.cookie, body: { name: "Renamed", isActive: false } });
    expect((await json<{ category: { code: string; name: string; isActive: boolean } }>(response)).category).toMatchObject({ code: "SPECIAL", name: "Renamed", isActive: false });
    expect(cw.dw.world.auditLog.at(-1)).toMatchObject({ action: "cargo.category.update" });
    expect((await cw.call("PATCH", `/api/cargo/categories/${category.id}`, { cookie: a.cookie, body: { code: "OTHER_CODE" } })).status).toBe(400);
    expect((await cw.call("PATCH", `/api/cargo/categories/${category.id}`, { cookie: a.cookie, body: {} })).status).toBe(400);
  });

  it("filters archived categories and refuses to delete one that orders use", async () => {
    const { cw, a } = await owner();
    const used = cw.addCategory(a.companyId, "USED");
    cw.addCategory(a.companyId, "OLD", { isActive: false });
    cw.markCategoryInUse(used.id);
    const codes = async (query: string): Promise<string[]> =>
      (await json<{ items: Array<{ code: string }> }>(await cw.call("GET", `/api/cargo/categories${query}`, { cookie: a.cookie }))).items.map((item) => item.code);
    expect(await codes("")).toEqual(["USED"]);
    expect(await codes("?status=archived")).toEqual(["OLD"]);
    const refused = await cw.call("DELETE", `/api/cargo/categories/${used.id}`, { cookie: a.cookie });
    expect(refused.status).toBe(409);
    expect(await errorCode(refused)).toBe("IN_USE");
    expect((await cw.call("DELETE", "/api/cargo/categories/missing_id", { cookie: a.cookie })).status).toBe(404);
  });
});