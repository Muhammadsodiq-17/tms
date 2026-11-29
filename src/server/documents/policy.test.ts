import type { DocumentMode } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { createComplianceWorld } from "../../../tests/helpers/compliance";
import { REQUIRABLE_TYPES, SUBJECT_TYPES, loadPolicy, severityFor, updatePolicy, updatePolicySchema, type IssueCode, type Severity } from "./policy";

const TABLE: ReadonlyArray<readonly [DocumentMode, IssueCode, Severity]> = [
  ["WARN_ONLY", "EXPIRED", "warn"],
  ["WARN_ONLY", "MISSING", "warn"],
  ["WARN_ONLY", "NO_EXPIRY", "warn"],
  ["WARN_ONLY", "EXPIRES_BEFORE_TRIP_END", "warn"],
  ["WARN_ONLY", "EXPIRING_SOON", "warn"],
  ["BLOCK_EXPIRED", "EXPIRED", "block"],
  ["BLOCK_EXPIRED", "MISSING", "warn"],
  ["BLOCK_EXPIRED", "NO_EXPIRY", "warn"],
  ["BLOCK_EXPIRED", "EXPIRES_BEFORE_TRIP_END", "warn"],
  ["BLOCK_EXPIRED", "EXPIRING_SOON", "warn"],
  ["STRICT", "EXPIRED", "block"],
  ["STRICT", "MISSING", "block"],
  ["STRICT", "NO_EXPIRY", "block"],
  ["STRICT", "EXPIRES_BEFORE_TRIP_END", "block"],
  ["STRICT", "EXPIRING_SOON", "warn"],
];

describe("severityFor", () => {
  it.each(TABLE)("%s + %s is %s", (mode, code, expected) => {
    expect(severityFor(mode, code)).toBe(expected);
  });

  it("never blocks in WARN_ONLY and always blocks EXPIRED in the other modes", () => {
    for (const [mode, code, severity] of TABLE) {
      if (mode === "WARN_ONLY") expect(severity).toBe("warn");
      if (mode !== "WARN_ONLY" && code === "EXPIRED") expect(severity).toBe("block");
    }
  });
});

describe("subject types", () => {
  it("only offers document types that can belong to a driver or a vehicle", () => {
    expect([...REQUIRABLE_TYPES].sort()).toEqual(["DRIVER_LICENSE", "INSURANCE", "VEHICLE_REGISTRATION"]);
    expect(SUBJECT_TYPES.driver).toEqual(["DRIVER_LICENSE"]);
    expect(SUBJECT_TYPES.vehicle).toContain("INSURANCE");
  });
});

describe("updatePolicySchema", () => {
  it.each([
    [{ mode: "STRICT" }],
    [{ warnDaysBeforeExpiry: 0 }],
    [{ warnDaysBeforeExpiry: 365 }],
    [{ requiredTypes: [] }],
    [{ requiredTypes: ["INSURANCE"] }],
  ])("accepts %j", (body) => {
    expect(updatePolicySchema.safeParse(body).success).toBe(true);
  });

  it.each([
    [{}],
    [{ mode: "LOOSE" }],
    [{ warnDaysBeforeExpiry: -1 }],
    [{ warnDaysBeforeExpiry: 366 }],
    [{ warnDaysBeforeExpiry: 1.5 }],
    [{ requiredTypes: ["CMR"] }],
    [{ requiredTypes: ["INSURANCE", "INSURANCE", "DRIVER_LICENSE", "VEHICLE_REGISTRATION"] }],
    [{ companyId: "company_other", mode: "STRICT" }],
  ])("rejects %j", (body) => {
    expect(updatePolicySchema.safeParse(body).success).toBe(false);
  });
});

describe("loadPolicy and updatePolicy", () => {
  async function setup() {
    const cw = createComplianceWorld();
    const a = await cw.makeCompany("A", "+998900000001");
    const actor = { companyId: a.companyId, userId: a.ownerId, role: "OWNER" as const, ip: null, userAgent: null };
    return { cw, a, actor };
  }

  it("falls back to a warn-only default with the three required types", async () => {
    const { cw, a } = await setup();
    expect(await loadPolicy(cw.deps, a.companyId)).toEqual({
      mode: "WARN_ONLY",
      warnDaysBeforeExpiry: 30,
      requiredTypes: ["DRIVER_LICENSE", "VEHICLE_REGISTRATION", "INSURANCE"],
    });
  });

  it("saves changes in a canonical order and writes one audit entry", async () => {
    const { cw, a, actor } = await setup();
    const saved = await updatePolicy(cw.deps, actor, { mode: "STRICT", requiredTypes: ["INSURANCE", "DRIVER_LICENSE"] });
    expect(saved).toEqual({ mode: "STRICT", warnDaysBeforeExpiry: 30, requiredTypes: ["DRIVER_LICENSE", "INSURANCE"] });
    expect(await loadPolicy(cw.deps, a.companyId)).toEqual(saved);
    expect(cw.dw.world.auditLog).toHaveLength(1);
    expect(cw.dw.world.auditLog[0]).toMatchObject({
      companyId: a.companyId,
      actorId: a.ownerId,
      action: "documents.policy.update",
      before: { mode: "WARN_ONLY" },
      after: { mode: "STRICT" },
    });
  });

  it("does nothing and writes no audit entry when nothing changes", async () => {
    const { cw, actor } = await setup();
    await updatePolicy(cw.deps, actor, { mode: "WARN_ONLY", warnDaysBeforeExpiry: 30 });
    expect(cw.dw.world.auditLog).toHaveLength(0);
  });
});