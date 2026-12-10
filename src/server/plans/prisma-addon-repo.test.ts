import { describe, expect, it } from "vitest";
import { createPrismaAddOnRepo, type AddOnDb } from "./prisma-addon-repo";

const NOW = new Date("2026-12-10T12:00:00.000Z");

interface Call {
  name: string;
  args: unknown;
}

interface FakeOptions {
  subscription?: { id: string } | null;
  addOn?: { id: string } | null;
  existingRow?: { expiresAt: Date | null } | null;
  updateCount?: number;
  catalog?: unknown[];
  leadRows?: Array<{ addOnCode: string | null }>;
}

function createFakeDb(options: FakeOptions = {}) {
  const calls: Call[] = [];
  const record =
    <T>(name: string, result: T) =>
    async (args: unknown): Promise<T> => {
      calls.push({ name, args });
      return result;
    };
  const lead = {
    id: "lead-1",
    kind: "ADDON",
    addOnCode: "GPS",
    status: "NEW",
    contactName: "Aziz",
    contactPhone: "+998900000001",
    note: null,
    createdAt: NOW,
  };

  const client: Record<string, unknown> = {
    addOn: {
      findMany: record("addOn.findMany", options.catalog ?? []),
      findFirst: record("addOn.findFirst", options.addOn === undefined ? { id: "addon-1" } : options.addOn),
    },
    addOnLead: {
      findMany: record("addOnLead.findMany", options.leadRows ?? []),
      create: record("addOnLead.create", lead),
      updateMany: record("addOnLead.updateMany", { count: 1 }),
    },
    subscription: {
      findUnique: record("subscription.findUnique", options.subscription === undefined ? { id: "sub-1" } : options.subscription),
    },
    subscriptionAddOn: {
      findFirst: record("subscriptionAddOn.findFirst", options.existingRow ?? null),
      upsert: record("subscriptionAddOn.upsert", {}),
      updateMany: record("subscriptionAddOn.updateMany", { count: options.updateCount ?? 1 }),
    },
  };
  client.$transaction = async (fn: (tx: unknown) => Promise<unknown>) => fn(client);
  return { db: client as unknown as AddOnDb, calls };
}

const json = (value: unknown): string => JSON.stringify(value);
const names = (calls: Call[]): string[] => calls.map((call) => call.name);

describe("catalogue and leads", () => {
  it("lists only active catalogue entries", async () => {
    const catalog = [{ code: "GPS", name: "GPS kuzatuv", monthlyPriceMinor: 15_000_000n, currency: "UZS" }];
    const { db, calls } = createFakeDb({ catalog });
    expect(await createPrismaAddOnRepo(db).listCatalog()).toEqual(catalog);
    expect(json(calls[0]?.args)).toContain('"isActive":true');
  });

  it("reads open leads of one company and drops leads without an add-on code", async () => {
    const { db, calls } = createFakeDb({ leadRows: [{ addOnCode: "GPS" }, { addOnCode: null }] });
    expect(await createPrismaAddOnRepo(db).openLeadCodes("company-a")).toEqual(["GPS"]);
    const args = json(calls[0]?.args);
    expect(args).toContain('"companyId":"company-a"');
    expect(args).toContain('"in":["NEW","CONTACTED"]');
  });

  it("stores a lead under the company it was given", async () => {
    const { db, calls } = createFakeDb();
    const created = await createPrismaAddOnRepo(db).createLead("company-a", {
      kind: "ADDON",
      addOnCode: "GPS",
      requestedById: "user-1",
      contactName: "Aziz",
      contactPhone: "+998900000001",
      note: null,
    });
    expect(created.id).toBe("lead-1");
    const args = json(calls[0]?.args);
    expect(args).toContain('"companyId":"company-a"');
    expect(args).toContain('"requestedById":"user-1"');
  });
});

describe("activate", () => {
  it("answers no_subscription and writes nothing", async () => {
    const { db, calls } = createFakeDb({ subscription: null });
    expect(await createPrismaAddOnRepo(db).activate("company-a", "GPS", NOW)).toBe("no_subscription");
    expect(names(calls)).toEqual(["subscription.findUnique"]);
  });

  it("answers already_active for a row without an end date or with a future end date", async () => {
    for (const expiresAt of [null, new Date(NOW.getTime() + 1000)]) {
      const { db, calls } = createFakeDb({ existingRow: { expiresAt } });
      expect(await createPrismaAddOnRepo(db).activate("company-a", "GPS", NOW)).toBe("already_active");
      expect(names(calls)).not.toContain("subscriptionAddOn.upsert");
      expect(names(calls)).not.toContain("addOnLead.updateMany");
    }
  });

  it("creates the row and closes the open leads of this company and code", async () => {
    const { db, calls } = createFakeDb();
    expect(await createPrismaAddOnRepo(db).activate("company-a", "GPS", NOW)).toBe("activated");
    const upsert = json(calls.find((call) => call.name === "subscriptionAddOn.upsert")?.args);
    expect(upsert).toContain('"companyId":"company-a"');
    expect(upsert).toContain('"subscriptionId":"sub-1"');
    expect(upsert).toContain('"addOnId":"addon-1"');
    expect(upsert).toContain('"expiresAt":null');
    const leads = json(calls.find((call) => call.name === "addOnLead.updateMany")?.args);
    expect(leads).toContain('"companyId":"company-a"');
    expect(leads).toContain('"addOnCode":"GPS"');
    expect(leads).toContain('"status":"CLOSED"');
  });

  it("reactivates a row whose end date has passed or is exactly now", async () => {
    for (const expiresAt of [new Date(NOW.getTime() - 1000), NOW]) {
      const { db, calls } = createFakeDb({ existingRow: { expiresAt } });
      expect(await createPrismaAddOnRepo(db).activate("company-a", "GPS", NOW)).toBe("activated");
      expect(names(calls)).toContain("subscriptionAddOn.upsert");
    }
  });

  it("fails loudly when the add-on is missing from the catalogue", async () => {
    const { db } = createFakeDb({ addOn: null });
    await expect(createPrismaAddOnRepo(db).activate("company-a", "GPS", NOW)).rejects.toThrow("catalogue");
  });
});

describe("deactivate", () => {
  it("answers no_subscription without an update", async () => {
    const { db, calls } = createFakeDb({ subscription: null });
    expect(await createPrismaAddOnRepo(db).deactivate("company-a", "GPS", NOW)).toBe("no_subscription");
    expect(names(calls)).toEqual(["subscription.findUnique"]);
  });

  it("ends an active row in one scoped update", async () => {
    const { db, calls } = createFakeDb({ updateCount: 1 });
    expect(await createPrismaAddOnRepo(db).deactivate("company-a", "GPS", NOW)).toBe("deactivated");
    const args = json(calls.find((call) => call.name === "subscriptionAddOn.updateMany")?.args);
    expect(args).toContain('"companyId":"company-a"');
    expect(args).toContain('"subscriptionId":"sub-1"');
    expect(args).toContain('"code":"GPS"');
    expect(args).toContain(`"data":{"expiresAt":"${NOW.toISOString()}"}`);
  });

  it("answers not_active when no active row matched", async () => {
    const { db } = createFakeDb({ updateCount: 0 });
    expect(await createPrismaAddOnRepo(db).deactivate("company-a", "GPS", NOW)).toBe("not_active");
  });
});

describe("company scoping", () => {
  it("puts the companyId into every query on a tenant table and never touches another company", async () => {
    const { db, calls } = createFakeDb({ leadRows: [{ addOnCode: "GPS" }] });
    const repo = createPrismaAddOnRepo(db);
    await repo.openLeadCodes("company-a");
    await repo.createLead("company-a", {
      kind: "ENTERPRISE",
      addOnCode: null,
      requestedById: "user-1",
      contactName: "Aziz",
      contactPhone: "+998900000001",
      note: null,
    });
    await repo.activate("company-a", "GPS", NOW);
    await repo.deactivate("company-a", "GPS", NOW);

    const tenantCalls = calls.filter((call) => !call.name.startsWith("addOn."));
    expect(tenantCalls.length).toBeGreaterThan(0);
    for (const call of tenantCalls) {
      expect(json(call.args), call.name).toContain("company-a");
      expect(json(call.args), call.name).not.toContain("company-b");
    }
  });
});