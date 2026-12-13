import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@/server/http";
import type * as Entitlements from "@/server/plans/entitlements";
import type { EntitlementRepo } from "@/server/plans/ports";
import { bodyOf, jsonRequest } from "../../../tests/helpers/memory";
import { createPayrollWorld } from "../../../tests/helpers/payroll-memory";
import {
  handleCreatePayroll,
  handleDeletePayroll,
  handleListPayroll,
  handlePayPayroll,
  handlePreviewPayroll,
  handleUpdatePayroll,
} from "./handlers";

vi.mock("@/server/plans/entitlements", async (importOriginal) => ({
  ...(await importOriginal<typeof Entitlements>()),
  assertWritable: vi.fn(async () => {
    throw new ApiError(402, "SUBSCRIPTION_EXPIRED");
  }),
}));

describe("expired subscription", () => {
  it("blocks every payroll write with 402 and keeps reads open", async () => {
    const t = await createPayrollWorld();
    const cookie = t.cookie;
    const body = { driverId: t.driverId, periodStart: "2026-11-01", periodEnd: "2026-11-15" };
    const first = await handleCreatePayroll(jsonRequest("POST", "/api/payroll", { body, cookie }), t.deps);
    const id = String(((await bodyOf(first)).entry as { id: string }).id);
    const deps = { ...t.deps, entitlements: {} as unknown as EntitlementRepo };

    const writes = [
      await handleCreatePayroll(jsonRequest("POST", "/api/payroll", { body, cookie }), deps),
      await handleUpdatePayroll(jsonRequest("PATCH", "/x", { body: { notes: "x" }, cookie }), deps, id),
      await handlePayPayroll(jsonRequest("POST", "/x", { cookie }), deps, id),
      await handleDeletePayroll(jsonRequest("DELETE", "/x", { cookie }), deps, id),
    ];
    for (const response of writes) expect(response.status).toBe(402);
    expect(t.memory.count()).toBe(1);

    expect((await handleListPayroll(jsonRequest("GET", "/api/payroll", { cookie }), deps)).status).toBe(200);
    const computed = await handlePreviewPayroll(jsonRequest("POST", "/api/payroll/preview", { body, cookie }), deps);
    expect(computed.status).toBe(200);
  });
});