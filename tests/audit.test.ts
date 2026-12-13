import type { PrismaClient } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { redact } from "@/server/audit/log";
import { createPrismaAuditReader, listAudit } from "@/server/audit/read";
import { handleRequestOtp, handleVerifyOtp } from "@/server/auth/handlers";
import { APP_URL, createTestWorld } from "./helpers/memory";

const post = (body: unknown): Request =>
  new Request(`${APP_URL}/api/x`, {
    method: "POST",
    headers: { origin: APP_URL, "content-type": "application/json" },
    body: JSON.stringify(body),
  });

describe("audit", () => {
  it("drops secrets and long keys", () => {
    const key = "k".repeat(40);
    const text = JSON.stringify(redact({ apiKey: key, tokenHash: "x", note: `key ${key}`, rows: [{ password: "p" }] }));
    expect(text).not.toContain(key);
    expect(text).not.toMatch(/tokenHash|password|apiKey/);
  });

  it("queries only the given company", async () => {
    const seen: unknown[] = [];
    const db = {
      auditLog: {
        findMany: (args: { where: unknown }) => { seen.push(args.where); return []; },
        count: (args: { where: unknown }) => { seen.push(args.where); return 0; },
      },
      $transaction: async (calls: unknown[]) => calls,
    } as unknown as PrismaClient;
    await createPrismaAuditReader(db).list("company_a", 0, 50);
    expect(seen).toEqual([{ companyId: "company_a" }, { companyId: "company_a" }]);
  });

  it("takes the company from the session, not the URL", async () => {
    const world = createTestWorld();
    const a = world.addCompany("A", "+998901111111");
    const b = world.addCompany("B", "+998902222222");
    const asked: string[] = [];
    const response = await listAudit(
      new Request(`${APP_URL}/api/audit?companyId=${b.companyId}`, { headers: { cookie: await world.cookieFor(a.ownerId) } }),
      {
        sessions: world.deps.sessions,
        users: world.deps.users,
        reader: { list: async (companyId) => { asked.push(companyId); return { items: [], total: 0 }; } },
      },
    );
    expect(response.status).toBe(200);
    expect(asked).toEqual([a.companyId]);
  });

  it("audits a login without the OTP code", async () => {
    const world = createTestWorld();
    const phone = "+998901111111";
    world.addCompany("A", phone);
    await handleRequestOtp(post({ phone }), world.deps);
    const code = world.lastCode(phone);
    expect((await handleVerifyOtp(post({ phone, code }), world.deps)).status).toBe(200);
    const entry = world.auditLog.find((item) => item.action === "auth.login");
    expect(entry).toBeDefined();
    expect(JSON.stringify(entry)).not.toContain(code);
  });
});