import { beforeEach, describe, expect, it } from "vitest";
import { bodyOf, jsonRequest } from "../../../tests/helpers/memory";
import { createPayrollWorld } from "../../../tests/helpers/payroll-memory";
import {
  handleCreatePayroll,
  handleDeletePayroll,
  handleGetPayroll,
  handleListPayroll,
  handlePayPayroll,
  handlePreviewPayroll,
  handleUpdatePayroll,
} from "./handlers";
import { periodEndOf, periodStartOf } from "./period";
import { tripWhere } from "./prisma-repos";

type Json = Record<string, unknown>;
const json = (value: unknown): Json => value as Json;
const errorCode = async (response: Response): Promise<unknown> => json((await bodyOf(response)).error).code;

let t: Awaited<ReturnType<typeof createPayrollWorld>>;
beforeEach(async () => {
  t = await createPayrollWorld();
});

const period = (over: Json = {}): Json => ({ driverId: t.driverId, periodStart: "2026-11-01", periodEnd: "2026-11-15", ...over });
const post = (body: unknown, cookie = t.cookie) =>
  handleCreatePayroll(jsonRequest("POST", "/api/payroll", { body, cookie }), t.deps);
const preview = (body: unknown, cookie = t.cookie) =>
  handlePreviewPayroll(jsonRequest("POST", "/api/payroll/preview", { body, cookie }), t.deps);
const list = (cookie = t.cookie) => handleListPayroll(jsonRequest("GET", "/api/payroll", { cookie }), t.deps);
const get = (id: string, cookie = t.cookie) =>
  handleGetPayroll(jsonRequest("GET", `/api/payroll/${id}`, { cookie }), t.deps, id);
const patch = (id: string, body: unknown, cookie = t.cookie) =>
  handleUpdatePayroll(jsonRequest("PATCH", `/api/payroll/${id}`, { body, cookie }), t.deps, id);
const pay = (id: string, cookie = t.cookie) =>
  handlePayPayroll(jsonRequest("POST", `/api/payroll/${id}/pay`, { cookie }), t.deps, id);
const remove = (id: string, cookie = t.cookie) =>
  handleDeletePayroll(jsonRequest("DELETE", `/api/payroll/${id}`, { cookie }), t.deps, id);

async function created(body: unknown = period()): Promise<Json> {
  const response = await post(body);
  expect(response.status).toBe(201);
  return json((await bodyOf(response)).entry);
}

function order(status: "DELIVERED" | "INVOICED" | "PAID" | "IN_TRANSIT", actual: string | null, planned: string): void {
  t.memory.addOrder({
    companyId: t.companyId,
    driverId: t.driverId,
    status,
    actual: actual === null ? null : new Date(actual),
    planned: new Date(planned),
  });
}

describe("access control", () => {
  it("needs a session and FINANCE access", async () => {
    expect((await list("")).status).toBe(401);
    expect((await post(period(), "")).status).toBe(401);
    expect((await list(t.driverCookie)).status).toBe(403);
    expect((await post(period(), t.driverCookie)).status).toBe(403);
    expect((await preview(period(), t.driverCookie)).status).toBe(403);
  });

  it("rejects a foreign origin", async () => {
    const response = await handleCreatePayroll(
      jsonRequest("POST", "/api/payroll", { body: period(), cookie: t.cookie, origin: "https://evil.example" }),
      t.deps,
    );
    expect(response.status).toBe(403);
    expect(await errorCode(response)).toBe("BAD_ORIGIN");
    expect(t.memory.count()).toBe(0);
  });

  it("hides entries and drivers of another company", async () => {
    const id = String((await created()).id);
    for (const response of [
      await get(id, t.otherCookie),
      await patch(id, { notes: "x" }, t.otherCookie),
      await pay(id, t.otherCookie),
      await remove(id, t.otherCookie),
    ]) {
      expect(response.status).toBe(404);
    }
    expect(await errorCode(await post(period(), t.otherCookie))).toBe("DRIVER_NOT_FOUND");
    expect(json(await bodyOf(await list(t.otherCookie))).total).toBe(0);
  });
});

describe("calculation", () => {
  it("counts finished orders inside the Tashkent days and applies driver defaults", async () => {
    order("DELIVERED", "2026-10-31T19:00:00.000Z", "2026-10-01T00:00:00.000Z"); // 1 Nov 00:00 local
    order("PAID", null, "2026-11-10T00:00:00.000Z");
    order("INVOICED", "2026-11-15T19:00:00.000Z", "2026-11-10T00:00:00.000Z"); // 16 Nov local
    order("IN_TRANSIT", null, "2026-11-10T00:00:00.000Z");
    const entry = await created(period({ deductionsMinor: "100000" }));
    expect(entry.tripCount).toBe(2);
    expect(entry.netPayMinor).toBe("1000000");
    expect(entry.periodStart).toBe("2026-11-01");
    expect(entry.periodEnd).toBe("2026-11-15");
  });

  it("previews without storing", async () => {
    const response = await preview(period());
    expect(response.status).toBe(200);
    expect(json((await bodyOf(response)).preview).overlaps).toBe(false);
    expect(t.memory.count()).toBe(0);
  });

  it("validates the range, amounts and net pay", async () => {
    expect(await errorCode(await post(period({ periodEnd: "2026-10-01" })))).toBe("INVALID_RANGE");
    expect(await errorCode(await post(period({ basePayMinor: "1.5" })))).toBe("VALIDATION_FAILED");
    expect(await errorCode(await post(period({ deductionsMinor: "9000000" })))).toBe("NEGATIVE_NET_PAY");
    expect(await errorCode(await post(period({ companyId: "x" })))).toBe("VALIDATION_FAILED");
    expect(t.memory.count()).toBe(0);
  });

  it("refuses overlapping periods per driver only", async () => {
    await created();
    const clash = await post(period({ periodStart: "2026-11-15", periodEnd: "2026-11-30" }));
    expect(clash.status).toBe(409);
    expect(await errorCode(clash)).toBe("PERIOD_OVERLAP");
    await created(period({ periodStart: "2026-11-16", periodEnd: "2026-11-30" }));
    await created(period({ driverId: t.secondDriverId }));
  });

  it("builds the trip filter for company, driver, status and delivery date", () => {
    const from = periodStartOf("2026-11-01");
    const to = periodEndOf("2026-11-15");
    expect(tripWhere("co", "dr", from, to)).toEqual({
      companyId: "co",
      driverId: "dr",
      status: { in: ["DELIVERED", "INVOICED", "PAID"] },
      OR: [{ actualDeliveryAt: { gte: from, lte: to } }, { actualDeliveryAt: null, plannedDeliveryAt: { gte: from, lte: to } }],
    });
  });
});

describe("lifecycle", () => {
  it("updates amounts and recounts trips", async () => {
    const id = String((await created()).id);
    order("DELIVERED", "2026-11-05T00:00:00.000Z", "2026-11-05T00:00:00.000Z");
    const response = await patch(id, { deductionsMinor: "50000", recount: true });
    expect(response.status).toBe(200);
    const entry = json((await bodyOf(response)).entry);
    expect(entry.tripCount).toBe(1);
    expect(entry.netPayMinor).toBe("1000000");
  });

  it("makes a paid entry immutable", async () => {
    const id = String((await created()).id);
    expect((await pay(id)).status).toBe(200);
    for (const response of [await pay(id), await patch(id, { notes: "x" }), await remove(id)]) {
      expect(response.status).toBe(409);
      expect(await errorCode(response)).toBe("PAYROLL_PAID");
    }
    expect(t.memory.count()).toBe(1);
  });

  it("deletes an unpaid entry once", async () => {
    const id = String((await created()).id);
    expect((await remove(id)).status).toBe(200);
    expect((await remove(id)).status).toBe(404);
  });
});