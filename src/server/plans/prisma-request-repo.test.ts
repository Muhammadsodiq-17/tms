import type { PrismaClient } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import type { AuditRecord } from "@/server/audit/port";
import { createPrismaPlanRequestRepo } from "./prisma-request-repo";

const NOW = new Date("2026-12-27T00:00:00Z");
const AUDIT = { action: "X" } as AuditRecord;

function fake(tx: object): PrismaClient {
  return { $transaction: (run: (client: object) => unknown) => run(tx) } as unknown as PrismaClient;
}

describe("createPrismaPlanRequestRepo", () => {
  it("sets openKey to the company, and maps a duplicate to already_pending", async () => {
    const create = vi.fn().mockRejectedValue({ code: "P2002" });
    const repo = createPrismaPlanRequestRepo(fake({ planChangeRequest: { create } }));
    const input = { companyId: "c1", requestedById: "u1", planCode: "STARTER", addOns: [], note: null };
    expect(await repo.create(input, AUDIT)).toBe("already_pending");
    expect(create.mock.calls[0]?.[0].data.openKey).toBe("c1");
  });

  it("applies nothing when the row is no longer pending", async () => {
    const updateMany = vi.fn().mockResolvedValue({ count: 0 });
    const write = vi.fn();
    const repo = createPrismaPlanRequestRepo(fake({ planChangeRequest: { updateMany }, auditLog: { create: write } }));
    expect(await repo.approve("r1", { decidedById: "s", now: NOW, periodDays: 30 }, AUDIT)).toBe("not_pending");
    expect(updateMany.mock.calls[0]?.[0].where).toEqual({ id: "r1", status: "PENDING" });
    expect(write).not.toHaveBeenCalled();
  });
});
