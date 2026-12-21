import type { PrismaClient } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { bodyOf, jsonRequest } from "../../../tests/helpers/memory";
import { createPayrollWorld } from "../../../tests/helpers/payroll-memory";
import { handleCreatePayroll, handleUpdateDriverPay } from "./handlers";
import { createPrismaPayrollRepo } from "./prisma-repos";

type Json = Record<string, unknown>;
const json = (value: unknown): Json => value as Json;
const errorCode = async (response: Response): Promise<unknown> => json((await bodyOf(response)).error).code;

let t: Awaited<ReturnType<typeof createPayrollWorld>>;
beforeEach(async () => {
  t = await createPayrollWorld();
  // One finished trip inside the period used below, so the per-trip amount counts too.
  t.memory.addOrder({ companyId: t.companyId, driverId: t.driverId, status: "DELIVERED", actual: null, planned: new Date("2026-11-10T00:00:00.000Z") });
});

const settings = (over: Json = {}): Json => ({ payCurrency: "USD", defaultBasePayMinor: "2000000", defaultPerTripPayMinor: "75000", ...over });
const patchPay = (id: string, body: unknown, cookie = t.cookie, origin?: string) =>
  handleUpdateDriverPay(jsonRequest("PATCH", `/api/payroll/drivers/${id}`, { body, cookie, ...(origin === undefined ? {} : { origin }) }), t.deps, id);

/** A new entry without amounts of its own: it starts from whatever the driver's defaults are right now. */
async function newEntry(): Promise<Json> {
  const response = await handleCreatePayroll(
    jsonRequest("POST", "/api/payroll", { body: { driverId: t.driverId, periodStart: "2026-11-01", periodEnd: "2026-11-15" }, cookie: t.cookie }),
    t.deps,
  );
  expect(response.status).toBe(201);
  return json(json(await bodyOf(response)).entry);
}

describe("driver pay settings", () => {
  it("replaces the currency and both amounts, and new entries start from them", async () => {
    const response = await patchPay(t.driverId, settings());
    expect(response.status).toBe(200);
    expect(json((await bodyOf(response)).driver)).toEqual({
      id: t.driverId,
      fullName: "Driver",
      payCurrency: "USD",
      defaultBasePayMinor: "2000000",
      defaultPerTripPayMinor: "75000",
    });
    const entry = await newEntry();
    expect(entry.currency).toBe("USD");
    expect(entry.tripCount).toBe(1);
    expect(entry.netPayMinor).toBe("2075000");
  });

  it("needs a session, FINANCE access and a same-origin request", async () => {
    expect((await patchPay(t.driverId, settings(), "")).status).toBe(401);
    expect((await patchPay(t.driverId, settings(), t.driverCookie)).status).toBe(403);
    const foreign = await patchPay(t.driverId, settings(), t.cookie, "https://evil.example");
    expect(foreign.status).toBe(403);
    expect(await errorCode(foreign)).toBe("BAD_ORIGIN");
    expect((await newEntry()).netPayMinor).toBe("1050000");
  });

  it.each([
    ["a missing amount", { defaultPerTripPayMinor: undefined }],
    ["a negative amount", { defaultBasePayMinor: "-5" }],
    ["a decimal amount", { defaultBasePayMinor: "1.5" }],
    ["an unknown currency", { payCurrency: "XXX" }],
    ["an extra field", { companyId: "x" }],
  ])("refuses %s and changes nothing", async (_label, over) => {
    const response = await patchPay(t.driverId, settings(over));
    expect(response.status).toBe(400);
    expect(await errorCode(response)).toBe("VALIDATION_FAILED");
    expect((await newEntry()).netPayMinor).toBe("1050000");
  });

  it("answers 404 for a driver of another company and for an unknown driver, and changes nothing", async () => {
    expect((await patchPay(t.driverId, settings(), t.otherCookie)).status).toBe(404);
    expect((await patchPay(`c${"9".repeat(24)}`, settings())).status).toBe(404);
    expect((await newEntry()).netPayMinor).toBe("1050000");
  });
});

describe("prisma repo: updateDriverPay", () => {
  const pay = { payCurrency: "USD", defaultBasePayMinor: BigInt(2_000_000), defaultPerTripPayMinor: BigInt(75_000) } as const;

  it("writes only inside the company and returns the new settings", async () => {
    const updateMany = vi.fn(async () => ({ count: 1 }));
    const findFirst = vi.fn(async () => ({ id: "d1", fullName: "Driver", ...pay }));
    const repo = createPrismaPayrollRepo({ driver: { updateMany, findFirst } } as unknown as PrismaClient);
    expect(await repo.updateDriverPay("company-a", "d1", pay)).toEqual({ id: "d1", fullName: "Driver", ...pay });
    expect(updateMany).toHaveBeenCalledWith({ where: { id: "d1", companyId: "company-a" }, data: pay });
  });

  it("returns null and reads nothing back when the driver is not in that company", async () => {
    const updateMany = vi.fn(async () => ({ count: 0 }));
    const findFirst = vi.fn(async () => null);
    const repo = createPrismaPayrollRepo({ driver: { updateMany, findFirst } } as unknown as PrismaClient);
    expect(await repo.updateDriverPay("company-b", "d1", pay)).toBeNull();
    expect(findFirst).not.toHaveBeenCalled();
  });
});