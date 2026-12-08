import type { PrismaClient } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { createNotifyWorld, NOW, sessionRequest } from "@/server/notifications/testing";
import { handleReminders, type RemindersDeps } from "./handlers";
import { createPrismaRemindersRepo } from "./prisma-repo";
import { loadReminders, localDate, type DocumentRow, type MaintenanceRow, type RemindersRepo } from "./service";

const date = (value: string) => new Date(`${value}T00:00:00.000Z`);

function repoOf(data: Record<string, { documents: DocumentRow[]; maintenance: MaintenanceRow[] }>): RemindersRepo {
  return {
    warnDays: async () => 30,
    timezone: async () => "Asia/Tashkent",
    documents: async (companyId) => data[companyId]?.documents ?? [],
    latestMaintenance: async (companyId) => data[companyId]?.maintenance ?? [],
  };
}

const doc = (id: string, expiresOn: string, over: Partial<DocumentRow> = {}): DocumentRow => ({
  id,
  title: `Doc ${id}`,
  type: "INSURANCE",
  expiresAt: date(expiresOn),
  vehiclePlate: "01A111AA",
  driverName: null,
  ...over,
});

const service = (id: string, over: Partial<MaintenanceRow>): MaintenanceRow => ({
  vehicleId: id,
  plate: `PLATE-${id}`,
  type: "OIL",
  nextDueAt: null,
  nextDueOdometerKm: null,
  odometerKm: 100_000,
  ...over,
});

describe("reminder merge", () => {
  it("merges documents and maintenance, overdue first", async () => {
    const repo = repoOf({
      "company-a": {
        documents: [doc("d1", "2026-12-10"), doc("d2", "2026-12-01"), doc("far", "2027-03-01")],
        maintenance: [
          service("v1", { nextDueAt: date("2026-12-15") }),
          service("v2", { nextDueOdometerKm: 99_000 }),
          service("v3", { nextDueOdometerKm: 100_500 }),
          service("none", {}),
          service("later", { nextDueAt: date("2027-02-01"), nextDueOdometerKm: 150_000 }),
        ],
      },
    });
    const result = await loadReminders({ repo, now: () => NOW }, "company-a", { documents: true, maintenance: true }, 50);
    expect(result.items.map((item) => [item.id, item.severity])).toEqual([
      ["maintenance:v2:OIL", "overdue"],
      ["document:d2", "overdue"],
      ["document:d1", "soon"],
      ["maintenance:v3:OIL", "soon"],
      ["maintenance:v1:OIL", "soon"],
    ]);
    expect(result.counts).toEqual({ overdue: 2, soon: 3 });
    expect(result.items.find((item) => item.id === "document:d1")).toMatchObject({
      daysLeft: 3,
      dueOn: "2026-12-10",
      subject: "01A111AA",
    });
    expect(result.items.find((item) => item.id === "maintenance:v3:OIL")).toMatchObject({ kmLeft: 500, dueKm: 100_500 });
  });

  it("limits the list but counts everything, and respects the scope", async () => {
    const repo = repoOf({
      "company-a": { documents: [doc("d1", "2026-12-10"), doc("d2", "2026-12-11")], maintenance: [service("v1", { nextDueAt: date("2026-12-09") })] },
    });
    const limited = await loadReminders({ repo, now: () => NOW }, "company-a", { documents: true, maintenance: true }, 1);
    expect(limited.items).toHaveLength(1);
    expect(limited.counts.soon).toBe(3);
    const docsOnly = await loadReminders({ repo, now: () => NOW }, "company-a", { documents: true, maintenance: false }, 50);
    expect(docsOnly.items.every((item) => item.kind === "DOCUMENT")).toBe(true);
  });

  it("uses the company's calendar day, not the UTC day", async () => {
    expect(localDate(new Date("2026-12-07T20:00:00.000Z"), "Asia/Tashkent")).toBe("2026-12-08");
    expect(localDate(new Date("2026-12-07T20:00:00.000Z"), "Not/AZone")).toBe("2026-12-07");
    const repo = repoOf({ "company-a": { documents: [doc("d1", "2026-12-08")], maintenance: [] } });
    const result = await loadReminders(
      { repo, now: () => new Date("2026-12-07T20:00:00.000Z") },
      "company-a",
      { documents: true, maintenance: false },
      10,
    );
    expect(result.items[0]).toMatchObject({ daysLeft: 0, severity: "soon" });
  });
});

describe("reminders route", () => {
  function routeDeps(): RemindersDeps {
    const world = createNotifyWorld();
    return {
      sessions: world.deps.sessions,
      users: world.deps.users,
      engine: world.deps.engine,
      now: () => NOW,
      repo: repoOf({
        "company-a": { documents: [doc("a1", "2026-12-10", { title: "A-DOC" })], maintenance: [] },
        "company-b": { documents: [doc("b1", "2026-12-10", { title: "B-DOC" })], maintenance: [] },
      }),
    };
  }

  it("shows each company only its own items", async () => {
    const deps = routeDeps();
    const a = await (await handleReminders(sessionRequest("owner-a", "/api/reminders?companyId=company-b"), deps)).text();
    expect(a).toContain("A-DOC");
    expect(a).not.toContain("B-DOC");
    const b = await (await handleReminders(sessionRequest("owner-b", "/api/reminders"), deps)).text();
    expect(b).toContain("B-DOC");
    expect(b).not.toContain("A-DOC");
  });

  it("needs a session and a valid limit, and follows the matrix", async () => {
    const deps = routeDeps();
    expect((await handleReminders(sessionRequest("nobody", "/api/reminders"), deps)).status).toBe(401);
    expect((await handleReminders(sessionRequest("owner-a", "/api/reminders?limit=0"), deps)).status).toBe(400);
    const denied = {
      ...deps,
      engine: { can: async () => false } as unknown as RemindersDeps["engine"],
    };
    expect((await handleReminders(sessionRequest("manager-a", "/api/reminders"), denied)).status).toBe(403);
  });
});

describe("Prisma reminders repository tenant scope", () => {
  it("puts the company into every query", async () => {
    const calls: Array<{ name: string; args: unknown }> = [];
    const model = (name: string) =>
      new Proxy(
        {},
        {
          get: (_target, method: string) => async (args: unknown) => {
            calls.push({ name: `${name}.${method}`, args });
            return method === "findMany" ? [] : null;
          },
        },
      );
    const db = {
      documentPolicy: model("documentPolicy"),
      company: model("company"),
      document: model("document"),
      maintenanceRecord: model("maintenanceRecord"),
    } as unknown as PrismaClient;
    const repo = createPrismaRemindersRepo(db);
    expect(await repo.warnDays("company-a")).toBe(30);
    expect(await repo.timezone("company-a")).toBe("Asia/Tashkent");
    await repo.documents("company-a", NOW, NOW);
    await repo.latestMaintenance("company-a");
    expect(calls).toHaveLength(4);
    for (const call of calls) expect(JSON.stringify(call.args), call.name).toContain('"company-a"');
    expect(JSON.stringify(calls[2].args)).toContain('"deletedAt":null');
  });
});