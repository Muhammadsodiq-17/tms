import { describe, expect, it } from "vitest";
import { VEHICLE_KINDS } from "@/lib/defaults";
import { createComplianceWorld } from "../../../tests/helpers/compliance";
import { canCarry, explainCarry, loadMatrix, resetRules, updateRules } from "./rules";

async function setup() {
  const cw = createComplianceWorld();
  const a = await cw.makeCompany("A", "+998900000001");
  const b = await cw.makeCompany("B", "+998900000002");
  const ids = cw.seedDefaults(a.companyId);
  const actor = { companyId: a.companyId, userId: a.ownerId, role: "OWNER" as const, ip: null, userAgent: null };
  return { cw, a, b, ids, actor };
}

describe("canCarry", () => {
  it("allows fuel only on tankers and medicine only on refrigerated vehicles", async () => {
    const { cw, a, ids } = await setup();
    for (const kind of VEHICLE_KINDS) {
      expect(await canCarry(cw.deps, a.companyId, ids.categoryId("FUEL"), ids.kindId(kind.code)), `FUEL ${kind.code}`).toBe(kind.code === "TANKER");
      expect(await canCarry(cw.deps, a.companyId, ids.categoryId("MEDICINE"), ids.kindId(kind.code)), `MEDICINE ${kind.code}`).toBe(kind.code === "REFRIGERATED");
    }
  });

  it("explains each outcome", async () => {
    const { cw, a, ids } = await setup();
    const decide = (category: string, kind: string) => explainCarry(cw.deps, a.companyId, ids.categoryId(category), ids.kindId(kind));
    expect(await decide("FUEL", "TANKER")).toEqual({ allowed: true, reason: "ALLOWED" });
    expect(await decide("FUEL", "TRUCK")).toEqual({ allowed: false, reason: "NOT_ALLOWED" });
    expect(await decide("OTHER", "TRUCK")).toEqual({ allowed: true, reason: "UNRESTRICTED" });
  });

  it("lets an unrestricted category pass on every kind, even a new kind and even with stale rule rows", async () => {
    const { cw, a, ids } = await setup();
    const custom = cw.dw.addKind(a.companyId, "CUSTOM_KIND");
    const other = ids.categoryId("OTHER");
    cw.setRule(a.companyId, other, ids.kindId("TRUCK"), false);
    for (const kind of VEHICLE_KINDS) expect(await canCarry(cw.deps, a.companyId, other, ids.kindId(kind.code))).toBe(true);
    expect(await canCarry(cw.deps, a.companyId, other, custom.id)).toBe(true);
  });

  it("does not allow a restricted category on a kind with no rule row", async () => {
    const { cw, a, ids } = await setup();
    const custom = cw.dw.addKind(a.companyId, "CUSTOM_KIND");
    expect(await explainCarry(cw.deps, a.companyId, ids.categoryId("GENERAL"), custom.id)).toEqual({ allowed: false, reason: "NO_RULE" });
  });

  it("reports an unknown category or kind, and treats another company's ids as unknown", async () => {
    const { cw, a, b, ids } = await setup();
    const bIds = cw.seedDefaults(b.companyId);
    await expect(canCarry(cw.deps, a.companyId, "cat_missing", ids.kindId("TRUCK"))).rejects.toMatchObject({ status: 404, code: "CATEGORY_NOT_FOUND" });
    await expect(canCarry(cw.deps, a.companyId, ids.categoryId("FUEL"), "kind_missing")).rejects.toMatchObject({ status: 404, code: "KIND_NOT_FOUND" });
    await expect(canCarry(cw.deps, a.companyId, bIds.categoryId("FUEL"), ids.kindId("TANKER"))).rejects.toMatchObject({ code: "CATEGORY_NOT_FOUND" });
    await expect(canCarry(cw.deps, a.companyId, ids.categoryId("FUEL"), bIds.kindId("TANKER"))).rejects.toMatchObject({ code: "KIND_NOT_FOUND" });
  });
});

describe("updateRules", () => {
  it("changes a cell, which changes canCarry, and audits the old and new value by code", async () => {
    const { cw, a, ids, actor } = await setup();
    const change = { categoryId: ids.categoryId("FUEL"), kindId: ids.kindId("TRUCK"), allowed: true };
    expect(await updateRules(cw.deps, actor, [change])).toEqual({ changed: 1 });
    expect(await canCarry(cw.deps, a.companyId, change.categoryId, change.kindId)).toBe(true);
    expect(cw.dw.world.auditLog).toHaveLength(1);
    expect(cw.dw.world.auditLog[0]).toMatchObject({
      companyId: a.companyId,
      actorId: a.ownerId,
      actorRole: "OWNER",
      action: "cargo.rules.update",
      entityType: "CargoVehicleRule",
      before: [{ category: "FUEL", kind: "TRUCK", allowed: false }],
      after: [{ category: "FUEL", kind: "TRUCK", allowed: true }],
    });
  });

  it("creates a rule for a kind that had none", async () => {
    const { cw, a, ids, actor } = await setup();
    const custom = cw.dw.addKind(a.companyId, "CUSTOM_KIND");
    await updateRules(cw.deps, actor, [{ categoryId: ids.categoryId("GENERAL"), kindId: custom.id, allowed: true }]);
    expect(await canCarry(cw.deps, a.companyId, ids.categoryId("GENERAL"), custom.id)).toBe(true);
  });

  it("writes nothing for cells that already have the value", async () => {
    const { cw, ids, actor } = await setup();
    expect(await updateRules(cw.deps, actor, [{ categoryId: ids.categoryId("FUEL"), kindId: ids.kindId("TANKER"), allowed: true }])).toEqual({ changed: 0 });
    expect(await updateRules(cw.deps, actor, [{ categoryId: ids.categoryId("FUEL"), kindId: ids.kindId("TRUCK"), allowed: false }])).toEqual({ changed: 0 });
    expect(cw.dw.world.auditLog).toHaveLength(0);
  });

  it("rejects a bad cell and applies none of the batch", async () => {
    const { cw, a, b, ids, actor } = await setup();
    const bIds = cw.seedDefaults(b.companyId);
    const good = { categoryId: ids.categoryId("FUEL"), kindId: ids.kindId("TRUCK"), allowed: true };
    await expect(updateRules(cw.deps, actor, [good, { categoryId: bIds.categoryId("FUEL"), kindId: ids.kindId("TRUCK"), allowed: true }])).rejects.toMatchObject({ status: 404, code: "CATEGORY_NOT_FOUND" });
    await expect(updateRules(cw.deps, actor, [good, { categoryId: ids.categoryId("FUEL"), kindId: bIds.kindId("TRUCK"), allowed: true }])).rejects.toMatchObject({ code: "KIND_NOT_FOUND" });
    await expect(updateRules(cw.deps, actor, [good, { categoryId: ids.categoryId("OTHER"), kindId: ids.kindId("TRUCK"), allowed: false }])).rejects.toMatchObject({ status: 400, code: "CATEGORY_UNRESTRICTED" });
    await expect(updateRules(cw.deps, actor, [good, { ...good, allowed: false }])).rejects.toMatchObject({ status: 400, code: "DUPLICATE_CELL" });
    expect(await canCarry(cw.deps, a.companyId, good.categoryId, good.kindId)).toBe(false);
    expect(cw.dw.world.auditLog).toHaveLength(0);
  });
});

describe("resetRules", () => {
  it("restores the built-in rules and leaves custom categories and kinds alone", async () => {
    const { cw, a, ids, actor } = await setup();
    const custom = cw.addCategory(a.companyId, "CUSTOM_CARGO");
    cw.setRule(a.companyId, custom.id, ids.kindId("TRUCK"), true);
    await updateRules(cw.deps, actor, [
      { categoryId: ids.categoryId("FUEL"), kindId: ids.kindId("TRUCK"), allowed: true },
      { categoryId: ids.categoryId("GENERAL"), kindId: ids.kindId("TRUCK"), allowed: false },
    ]);
    cw.dw.world.auditLog.length = 0;

    expect(await resetRules(cw.deps, actor)).toEqual({ changed: 2 });
    expect(await canCarry(cw.deps, a.companyId, ids.categoryId("FUEL"), ids.kindId("TRUCK"))).toBe(false);
    expect(await canCarry(cw.deps, a.companyId, ids.categoryId("GENERAL"), ids.kindId("TRUCK"))).toBe(true);
    expect(await canCarry(cw.deps, a.companyId, custom.id, ids.kindId("TRUCK"))).toBe(true);
    expect(cw.dw.world.auditLog).toHaveLength(1);
    expect(cw.dw.world.auditLog[0]).toMatchObject({ action: "cargo.rules.reset" });
    expect(await resetRules(cw.deps, actor)).toEqual({ changed: 0 });
  });

  it("does not touch another company's rules (company A cannot write company B)", async () => {
    const { cw, b, actor } = await setup();
    const bIds = cw.seedDefaults(b.companyId);
    cw.setRule(b.companyId, bIds.categoryId("FUEL"), bIds.kindId("TRUCK"), true);
    await resetRules(cw.deps, actor);
    expect(await canCarry(cw.deps, b.companyId, bIds.categoryId("FUEL"), bIds.kindId("TRUCK"))).toBe(true);
  });
});

describe("loadMatrix", () => {
  it("returns only the company's categories, kinds and cells", async () => {
    const { cw, a, b } = await setup();
    cw.seedDefaults(b.companyId);
    const matrix = await loadMatrix(cw.deps, a.companyId);
    expect(matrix.categories).toHaveLength(9);
    expect(matrix.kinds).toHaveLength(8);
    expect(matrix.cells).toHaveLength(64);
    expect(matrix.categories.every((category) => category.companyId === a.companyId)).toBe(true);
  });
});