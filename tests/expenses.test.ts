import type { PermissionAction, Role } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  handleCreateExpense,
  handleDeleteExpense,
  handleGetExpense,
  handleListExpenses,
  handleUpdateExpense,
} from "@/server/expenses/handlers";
import type {
  ExpenseFilter,
  ExpenseInput,
  ExpenseRecord,
  ExpenseRefName,
  ExpenseRepo,
  ExpenseSource,
  ExpensesDeps,
  ExpenseTotalsRow,
} from "@/server/expenses/ports";
import { APP_URL, bodyOf, createTestWorld, jsonRequest, type RequestOptions, type TestWorld } from "./helpers/memory";

// The real gate (assertWritable) is covered by the plans tests. Here only the wiring is under test:
// every write handler must call requireWritable with the verified company, and reads must not.
const gate = vi.hoisted(() => ({ expired: new Set<string>() }));

vi.mock("@/server/plans/writable", async () => {
  const { ApiError } = await import("@/server/http");
  return {
    requireWritable: (_request: Request, _deps: unknown, ctx?: { readonly companyId: string }): Promise<void> => {
      if (ctx !== undefined && gate.expired.has(ctx.companyId)) {
        return Promise.reject(new ApiError(402, "SUBSCRIPTION_EXPIRED"));
      }
      return Promise.resolve();
    },
  };
});

beforeEach(() => {
  gate.expired.clear();
});

// ───── In-memory repo ─────

type RefKind = "order" | "vehicle" | "driver";

interface MemoryExpenses {
  readonly repo: ExpenseRepo;
  addRef(companyId: string, kind: RefKind, id: string, label: string): void;
  /** A row owned by a fuel entry or a maintenance record. */
  addLinked(companyId: string, source: ExpenseSource, overrides?: Partial<ExpenseInput>): ExpenseRecord;
  rowsOf(companyId: string): ExpenseRecord[];
}

function createMemoryExpenses(): MemoryExpenses {
  const rows: Array<{ companyId: string; expense: ExpenseRecord }> = [];
  const refs = new Map<string, string>();
  let counter = 0;

  const refKey = (companyId: string, kind: RefKind, id: string): string => `${companyId}:${kind}:${id}`;
  const labelOf = (companyId: string, kind: RefKind, id: string | null): string | null =>
    id === null ? null : (refs.get(refKey(companyId, kind, id)) ?? null);
  const hasRef = (companyId: string, kind: RefKind, id: string | null): boolean =>
    id === null || refs.has(refKey(companyId, kind, id));

  function make(companyId: string, input: ExpenseInput, source: ExpenseSource | null): ExpenseRecord {
    counter += 1;
    return {
      id: `exp_${counter}`,
      category: input.category,
      amountMinor: input.amountMinor,
      currency: input.currency,
      incurredAt: input.incurredAt,
      description: input.description,
      orderId: input.orderId,
      orderNumber: labelOf(companyId, "order", input.orderId),
      vehicleId: input.vehicleId,
      vehiclePlate: labelOf(companyId, "vehicle", input.vehicleId),
      driverId: input.driverId,
      driverName: labelOf(companyId, "driver", input.driverId),
      source,
      createdAt: new Date(Date.UTC(2026, 10, 25, 12, 0, counter)),
    };
  }

  function matches(companyId: string, filter: ExpenseFilter, expense: ExpenseRecord, rowCompanyId: string): boolean {
    if (rowCompanyId !== companyId) return false;
    if (filter.category !== null && expense.category !== filter.category) return false;
    if (filter.currency !== null && expense.currency !== filter.currency) return false;
    if (filter.orderId !== null && expense.orderId !== filter.orderId) return false;
    if (filter.vehicleId !== null && expense.vehicleId !== filter.vehicleId) return false;
    if (filter.driverId !== null && expense.driverId !== filter.driverId) return false;
    if (filter.from !== null && expense.incurredAt.getTime() < filter.from.getTime()) return false;
    if (filter.to !== null && expense.incurredAt.getTime() > filter.to.getTime()) return false;
    if (filter.q !== null && expense.description?.toLowerCase().includes(filter.q.toLowerCase()) !== true) return false;
    if (filter.source === "manual" && expense.source !== null) return false;
    if (filter.source === "linked" && expense.source === null) return false;
    return true;
  }

  const repo: ExpenseRepo = {
    async list(companyId, query) {
      const found = rows
        .filter((row) => matches(companyId, query, row.expense, row.companyId))
        .map((row) => row.expense)
        .sort(
          (a, b) =>
            b.incurredAt.getTime() - a.incurredAt.getTime() ||
            b.createdAt.getTime() - a.createdAt.getTime() ||
            b.id.localeCompare(a.id),
        );
      return { items: found.slice(query.offset, query.offset + query.limit).map((e) => ({ ...e })), total: found.length };
    },

    async totals(companyId, filter) {
      const groups = new Map<string, ExpenseTotalsRow>();
      for (const row of rows) {
        if (!matches(companyId, filter, row.expense, row.companyId)) continue;
        const key = `${row.expense.currency}:${row.expense.category}`;
        const group = groups.get(key);
        if (group === undefined) {
          groups.set(key, {
            currency: row.expense.currency,
            category: row.expense.category,
            totalMinor: row.expense.amountMinor,
            count: 1,
          });
        } else {
          group.totalMinor += row.expense.amountMinor;
          group.count += 1;
        }
      }
      return [...groups.values()];
    },

    async find(companyId, id) {
      const row = rows.find((r) => r.companyId === companyId && r.expense.id === id);
      return row === undefined ? null : { ...row.expense };
    },

    async missingRefs(companyId, wanted) {
      const missing: ExpenseRefName[] = [];
      if (!hasRef(companyId, "order", wanted.orderId)) missing.push("order");
      if (!hasRef(companyId, "vehicle", wanted.vehicleId)) missing.push("vehicle");
      if (!hasRef(companyId, "driver", wanted.driverId)) missing.push("driver");
      return missing;
    },

    async create(companyId, input) {
      const expense = make(companyId, input, null);
      rows.push({ companyId, expense });
      return { ...expense };
    },

    // The linked-row rule: a row owned by a fuel entry or a maintenance record is never changed here.
    async update(companyId, id, patch) {
      const row = rows.find((r) => r.companyId === companyId && r.expense.id === id);
      if (row === undefined) return { ok: false, reason: "NOT_FOUND" };
      if (row.expense.source !== null) return { ok: false, reason: "LINKED", source: row.expense.source };
      const next: ExpenseRecord = { ...row.expense };
      if (patch.category !== undefined) next.category = patch.category;
      if (patch.amountMinor !== undefined) next.amountMinor = patch.amountMinor;
      if (patch.currency !== undefined) next.currency = patch.currency;
      if (patch.incurredAt !== undefined) next.incurredAt = patch.incurredAt;
      if (patch.description !== undefined) next.description = patch.description;
      if (patch.orderId !== undefined) {
        next.orderId = patch.orderId;
        next.orderNumber = labelOf(companyId, "order", patch.orderId);
      }
      if (patch.vehicleId !== undefined) {
        next.vehicleId = patch.vehicleId;
        next.vehiclePlate = labelOf(companyId, "vehicle", patch.vehicleId);
      }
      if (patch.driverId !== undefined) {
        next.driverId = patch.driverId;
        next.driverName = labelOf(companyId, "driver", patch.driverId);
      }
      row.expense = next;
      return { ok: true, expense: { ...next } };
    },

    async delete(companyId, id) {
      const index = rows.findIndex((r) => r.companyId === companyId && r.expense.id === id);
      const row = rows[index];
      if (row === undefined) return { ok: false, reason: "NOT_FOUND" };
      if (row.expense.source !== null) return { ok: false, reason: "LINKED", source: row.expense.source };
      rows.splice(index, 1);
      return { ok: true };
    },
  };

  return {
    repo,
    addRef(companyId, kind, id, label) {
      refs.set(refKey(companyId, kind, id), label);
    },
    addLinked(companyId, source, overrides = {}) {
      const input: ExpenseInput = {
        category: source === "FUEL" ? "FUEL" : "REPAIR",
        amountMinor: 90_000n,
        currency: "UZS",
        incurredAt: new Date("2026-11-18T00:00:00.000Z"),
        description: null,
        orderId: null,
        vehicleId: null,
        driverId: null,
        ...overrides,
      };
      const expense = make(companyId, input, source);
      rows.push({ companyId, expense });
      return { ...expense };
    },
    rowsOf(companyId) {
      return rows.filter((row) => row.companyId === companyId).map((row) => ({ ...row.expense }));
    },
  };
}

// ───── Harness ─────

type Call = (method: string, path: string, options?: RequestOptions) => Promise<Response>;

function router(deps: ExpensesDeps): Call {
  return async (method, path, options) => {
    const request = jsonRequest(method, path, options);
    const { pathname } = new URL(request.url);
    if (pathname === "/api/expenses") {
      if (method === "GET") return handleListExpenses(request, deps);
      if (method === "POST") return handleCreateExpense(request, deps);
    }
    const id = /^\/api\/expenses\/([^/]+)$/.exec(pathname)?.[1];
    if (id !== undefined) {
      if (method === "GET") return handleGetExpense(request, deps, id);
      if (method === "PATCH") return handleUpdateExpense(request, deps, id);
      if (method === "DELETE") return handleDeleteExpense(request, deps, id);
    }
    throw new Error(`no route for ${method} ${path}`);
  };
}

interface Tenant {
  companyId: string;
  ownerId: string;
  cookie: string;
}

function bootstrap() {
  const world = createTestWorld();
  const memory = createMemoryExpenses();
  const deps: ExpensesDeps = {
    sessions: world.deps.sessions,
    users: world.deps.users,
    engine: world.deps.engine,
    appUrl: APP_URL,
    now: world.deps.now,
    expenses: memory.repo,
  };
  const call = router(deps);

  async function tenant(name: string, phone: string): Promise<Tenant> {
    const { companyId, ownerId } = world.addCompany(name, phone);
    return { companyId, ownerId, cookie: await world.cookieFor(ownerId) };
  }

  async function member(companyId: string, role: Role, phone: string): Promise<string> {
    const user = world.addUser({ companyId, role, phone });
    return world.cookieFor(user.id);
  }

  return { world, memory, call, tenant, member };
}

/** Sets the FINANCE row of one role. Must run before that company's first request (the engine caches the matrix). */
function setFinance(world: TestWorld, companyId: string, role: Role, allowed: Record<PermissionAction, boolean>): void {
  const cells = world.permissionCells.get(companyId);
  if (cells === undefined) throw new Error(`no permission cells for ${companyId}`);
  for (const action of ["VIEW", "EDIT", "DELETE"] as const) {
    const cell = cells.find((c) => c.role === role && c.area === "FINANCE" && c.action === action);
    if (cell === undefined) cells.push({ role, area: "FINANCE", action, allowed: allowed[action] });
    else cell.allowed = allowed[action];
  }
}

const VALID = {
  category: "FUEL",
  amountMinor: "150000",
  currency: "UZS",
  incurredAt: "2026-11-20",
  description: "Diesel for the Samarkand run",
};

function errorCode(body: Record<string, unknown>): string {
  const error = body.error as { code?: string } | undefined;
  return error?.code ?? "";
}

async function create(call: Call, cookie: string, overrides: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
  const response = await call("POST", "/api/expenses", { cookie, body: { ...VALID, ...overrides } });
  expect(response.status).toBe(201);
  return (await bodyOf(response)).expense as Record<string, unknown>;
}

// ───── Tests ─────

describe("expenses: create, read and totals", () => {
  it("creates an expense with a string amount and never exposes receiptKey", async () => {
    const { call, tenant } = bootstrap();
    const a = await tenant("Company A", "+998901000001");

    const response = await call("POST", "/api/expenses", { cookie: a.cookie, body: VALID });
    expect(response.status).toBe(201);
    const expense = (await bodyOf(response)).expense as Record<string, unknown>;
    expect(expense).toMatchObject({
      category: "FUEL",
      amountMinor: "150000",
      currency: "UZS",
      incurredAt: "2026-11-20T00:00:00.000Z",
      source: null,
      orderId: null,
      vehicleId: null,
    });
    expect("receiptKey" in expense).toBe(false);

    const fetched = await call("GET", `/api/expenses/${String(expense.id)}`, { cookie: a.cookie });
    expect(fetched.status).toBe(200);
  });

  it("keeps currencies apart in the totals and totals ignore pagination", async () => {
    const { call, tenant } = bootstrap();
    const a = await tenant("Company A", "+998901000001");
    await create(call, a.cookie, { category: "FUEL", amountMinor: "150000", currency: "UZS" });
    await create(call, a.cookie, { category: "TOLL", amountMinor: "50000", currency: "UZS" });
    await create(call, a.cookie, { category: "OTHER", amountMinor: "1000", currency: "USD" });

    const response = await call("GET", "/api/expenses?limit=1", { cookie: a.cookie });
    expect(response.status).toBe(200);
    const body = await bodyOf(response);
    expect(body.total).toBe(3);
    expect((body.items as unknown[]).length).toBe(1);

    const totals = body.totals as Array<{ currency: string; totalMinor: string; count: number; byCategory: Array<{ category: string; totalMinor: string }> }>;
    expect(totals.map((entry) => entry.currency)).toEqual(["UZS", "USD"]);
    expect(totals[0]).toMatchObject({ currency: "UZS", totalMinor: "200000", count: 2 });
    expect(totals[1]).toMatchObject({ currency: "USD", totalMinor: "1000", count: 1 });
    expect(totals[0]?.byCategory.map((row) => row.category).sort()).toEqual(["FUEL", "TOLL"]);
  });

  it("updates and deletes a manual expense", async () => {
    const { call, tenant, memory } = bootstrap();
    const a = await tenant("Company A", "+998901000001");
    const expense = await create(call, a.cookie);
    const path = `/api/expenses/${String(expense.id)}`;

    const patched = await call("PATCH", path, { cookie: a.cookie, body: { amountMinor: "175000", description: "Corrected" } });
    expect(patched.status).toBe(200);
    expect((await bodyOf(patched)).expense).toMatchObject({ amountMinor: "175000", description: "Corrected", currency: "UZS" });

    expect((await call("DELETE", path, { cookie: a.cookie })).status).toBe(200);
    expect(memory.rowsOf(a.companyId)).toHaveLength(0);
    expect((await call("GET", path, { cookie: a.cookie })).status).toBe(404);
  });
});

describe("expenses: validation", () => {
  it.each([
    ["a zero amount", { amountMinor: "0" }],
    ["a numeric amount", { amountMinor: 1500 }],
    ["a decimal amount", { amountMinor: "12.5" }],
    ["a negative amount", { amountMinor: "-5" }],
    ["an unknown category", { category: "GIFT" }],
    ["an impossible date", { incurredAt: "2026-13-40" }],
    ["a receiptKey (not writable)", { receiptKey: "receipts/x.pdf" }],
  ])("rejects %s", async (_label, overrides) => {
    const { call, tenant, memory } = bootstrap();
    const a = await tenant("Company A", "+998901000001");
    const response = await call("POST", "/api/expenses", { cookie: a.cookie, body: { ...VALID, ...overrides } });
    expect(response.status).toBe(400);
    expect(errorCode(await bodyOf(response))).toBe("VALIDATION_FAILED");
    expect(memory.rowsOf(a.companyId)).toHaveLength(0);
  });

  it("rejects an empty patch and a receiptKey patch", async () => {
    const { call, tenant } = bootstrap();
    const a = await tenant("Company A", "+998901000001");
    const expense = await create(call, a.cookie);
    const path = `/api/expenses/${String(expense.id)}`;
    expect((await call("PATCH", path, { cookie: a.cookie, body: {} })).status).toBe(400);
    expect((await call("PATCH", path, { cookie: a.cookie, body: { receiptKey: "x" } })).status).toBe(400);
  });

  it("rejects a date more than a day in the future but allows tomorrow", async () => {
    const { call, tenant } = bootstrap();
    const a = await tenant("Company A", "+998901000001");
    const far = await call("POST", "/api/expenses", { cookie: a.cookie, body: { ...VALID, incurredAt: "2026-12-30" } });
    expect(far.status).toBe(400);
    expect(errorCode(await bodyOf(far))).toBe("FUTURE_DATE");
    const tomorrow = await call("POST", "/api/expenses", { cookie: a.cookie, body: { ...VALID, incurredAt: "2026-11-26" } });
    expect(tomorrow.status).toBe(201);
  });

  it("checks that the order, vehicle and driver exist inside the company", async () => {
    const { call, tenant, memory } = bootstrap();
    const a = await tenant("Company A", "+998901000001");
    const b = await tenant("Company B", "+998901000002");
    memory.addRef(a.companyId, "vehicle", "veh_a", "01A123BC");
    memory.addRef(a.companyId, "order", "ord_a", "ORD-0001");
    memory.addRef(b.companyId, "vehicle", "veh_b", "01B999BB");

    const unknownOrder = await call("POST", "/api/expenses", { cookie: a.cookie, body: { ...VALID, orderId: "ord_missing" } });
    expect(unknownOrder.status).toBe(400);
    expect(errorCode(await bodyOf(unknownOrder))).toBe("ORDER_NOT_FOUND");

    const foreignVehicle = await call("POST", "/api/expenses", { cookie: a.cookie, body: { ...VALID, vehicleId: "veh_b" } });
    expect(foreignVehicle.status).toBe(400);
    expect(errorCode(await bodyOf(foreignVehicle))).toBe("VEHICLE_NOT_FOUND");

    const linked = await call("POST", "/api/expenses", {
      cookie: a.cookie,
      body: { ...VALID, orderId: "ord_a", vehicleId: "veh_a" },
    });
    expect(linked.status).toBe(201);
    expect((await bodyOf(linked)).expense).toMatchObject({
      orderId: "ord_a",
      orderNumber: "ORD-0001",
      vehicleId: "veh_a",
      vehiclePlate: "01A123BC",
    });
  });
});

describe("expenses: tenant isolation", () => {
  it("company A cannot read, change or delete company B's expense", async () => {
    const { call, tenant, memory } = bootstrap();
    const a = await tenant("Company A", "+998901000001");
    const b = await tenant("Company B", "+998901000002");
    const expense = await create(call, b.cookie, { amountMinor: "777000" });
    const path = `/api/expenses/${String(expense.id)}`;

    expect((await call("GET", path, { cookie: a.cookie })).status).toBe(404);
    expect((await call("PATCH", path, { cookie: a.cookie, body: { amountMinor: "1" } })).status).toBe(404);
    expect((await call("DELETE", path, { cookie: a.cookie })).status).toBe(404);

    const listA = await bodyOf(await call("GET", "/api/expenses", { cookie: a.cookie }));
    expect(listA.total).toBe(0);
    expect(listA.totals).toEqual([]);

    const rowsB = memory.rowsOf(b.companyId);
    expect(rowsB).toHaveLength(1);
    expect(rowsB[0]?.amountMinor).toBe(777_000n);

    expect((await call("GET", path, { cookie: b.cookie })).status).toBe(200);
  });

  it("ignores a companyId smuggled into the body or the query", async () => {
    const { call, tenant, memory } = bootstrap();
    const a = await tenant("Company A", "+998901000001");
    const b = await tenant("Company B", "+998901000002");

    const response = await call("POST", "/api/expenses", { cookie: a.cookie, body: { ...VALID, companyId: b.companyId } });
    expect(response.status).toBe(400);
    expect(memory.rowsOf(b.companyId)).toHaveLength(0);

    await create(call, b.cookie);
    const listed = await bodyOf(await call("GET", `/api/expenses?companyId=${b.companyId}`, { cookie: a.cookie }));
    expect(listed.total).toBe(0);
  });
});

describe("expenses: rows linked to fuel and maintenance", () => {
  it("lists them with their source and refuses update and delete with 409 LINKED_EXPENSE", async () => {
    const { call, tenant, memory } = bootstrap();
    const a = await tenant("Company A", "+998901000001");
    const fuel = memory.addLinked(a.companyId, "FUEL");
    const service = memory.addLinked(a.companyId, "MAINTENANCE");
    const manual = await create(call, a.cookie);

    const all = await bodyOf(await call("GET", "/api/expenses", { cookie: a.cookie }));
    const items = all.items as Array<{ id: string; source: string | null }>;
    expect(items.find((item) => item.id === fuel.id)?.source).toBe("FUEL");
    expect(items.find((item) => item.id === service.id)?.source).toBe("MAINTENANCE");
    expect(items.find((item) => item.id === manual.id)?.source).toBeNull();

    const patch = await call("PATCH", `/api/expenses/${fuel.id}`, { cookie: a.cookie, body: { amountMinor: "1" } });
    expect(patch.status).toBe(409);
    const patchBody = await bodyOf(patch);
    expect(errorCode(patchBody)).toBe("LINKED_EXPENSE");
    expect((patchBody.error as { source?: string }).source).toBe("FUEL");

    const del = await call("DELETE", `/api/expenses/${service.id}`, { cookie: a.cookie });
    expect(del.status).toBe(409);
    expect((await bodyOf(del)).error).toMatchObject({ code: "LINKED_EXPENSE", source: "MAINTENANCE" });

    const unchanged = memory.rowsOf(a.companyId).filter((row) => row.source !== null);
    expect(unchanged).toHaveLength(2);
    expect(unchanged.find((row) => row.id === fuel.id)?.amountMinor).toBe(90_000n);

    expect((await call("GET", `/api/expenses/${fuel.id}`, { cookie: a.cookie })).status).toBe(200);
  });

  it("filters by source", async () => {
    const { call, tenant, memory } = bootstrap();
    const a = await tenant("Company A", "+998901000001");
    memory.addLinked(a.companyId, "FUEL");
    memory.addLinked(a.companyId, "MAINTENANCE");
    await create(call, a.cookie);

    const manual = await bodyOf(await call("GET", "/api/expenses?source=manual", { cookie: a.cookie }));
    const linked = await bodyOf(await call("GET", "/api/expenses?source=linked", { cookie: a.cookie }));
    expect(manual.total).toBe(1);
    expect(linked.total).toBe(2);
  });

  it("a linked row of company B is 404 for company A, not 409", async () => {
    const { call, tenant, memory } = bootstrap();
    const a = await tenant("Company A", "+998901000001");
    const b = await tenant("Company B", "+998901000002");
    const fuel = memory.addLinked(b.companyId, "FUEL");
    expect((await call("PATCH", `/api/expenses/${fuel.id}`, { cookie: a.cookie, body: { amountMinor: "1" } })).status).toBe(404);
    expect((await call("DELETE", `/api/expenses/${fuel.id}`, { cookie: a.cookie })).status).toBe(404);
  });
});

describe("expenses: filters", () => {
  it("filters by category, text, and an inclusive date range", async () => {
    const { call, tenant } = bootstrap();
    const a = await tenant("Company A", "+998901000001");
    await create(call, a.cookie, { category: "FUEL", incurredAt: "2026-11-10", description: "Diesel Bukhara" });
    await create(call, a.cookie, { category: "TOLL", incurredAt: "2026-11-20", description: "Toll road" });
    await create(call, a.cookie, { category: "FUEL", incurredAt: "2026-11-25", description: "Diesel Tashkent" });

    const totalOf = async (query: string): Promise<unknown> =>
      (await bodyOf(await call("GET", `/api/expenses${query}`, { cookie: a.cookie }))).total;

    expect(await totalOf("?category=FUEL")).toBe(2);
    expect(await totalOf("?q=DIESEL")).toBe(2);
    expect(await totalOf("?from=2026-11-20&to=2026-11-20")).toBe(1);
    expect(await totalOf("?from=2026-11-11&to=2026-11-25")).toBe(2);
  });

  it("rejects a range whose end is before its start", async () => {
    const { call, tenant } = bootstrap();
    const a = await tenant("Company A", "+998901000001");
    const response = await call("GET", "/api/expenses?from=2026-11-20&to=2026-11-10", { cookie: a.cookie });
    expect(response.status).toBe(400);
    expect(errorCode(await bodyOf(response))).toBe("INVALID_RANGE");
  });

  it("rejects an unknown category filter", async () => {
    const { call, tenant } = bootstrap();
    const a = await tenant("Company A", "+998901000001");
    expect((await call("GET", "/api/expenses?category=GIFT", { cookie: a.cookie })).status).toBe(400);
  });
});

describe("expenses: permissions", () => {
  it("answers 401 without a session", async () => {
    const { call } = bootstrap();
    expect((await call("GET", "/api/expenses")).status).toBe(401);
    expect((await call("POST", "/api/expenses", { body: VALID })).status).toBe(401);
  });

  it("denies a role that has no FINANCE access", async () => {
    const { world, call, tenant, member, memory } = bootstrap();
    const a = await tenant("Company A", "+998901000001");
    setFinance(world, a.companyId, "DRIVER", { VIEW: false, EDIT: false, DELETE: false });
    const driver = await member(a.companyId, "DRIVER", "+998901000010");
    const expense = await create(call, a.cookie);
    const path = `/api/expenses/${String(expense.id)}`;

    expect((await call("GET", "/api/expenses", { cookie: driver })).status).toBe(403);
    expect((await call("GET", path, { cookie: driver })).status).toBe(403);
    expect((await call("POST", "/api/expenses", { cookie: driver, body: VALID })).status).toBe(403);
    expect((await call("PATCH", path, { cookie: driver, body: { amountMinor: "1" } })).status).toBe(403);
    expect((await call("DELETE", path, { cookie: driver })).status).toBe(403);
    expect(memory.rowsOf(a.companyId)).toHaveLength(1);
  });

  it("a view-only role can read but not write", async () => {
    const { world, call, tenant, member, memory } = bootstrap();
    const a = await tenant("Company A", "+998901000001");
    setFinance(world, a.companyId, "DRIVER", { VIEW: true, EDIT: false, DELETE: false });
    const viewer = await member(a.companyId, "DRIVER", "+998901000010");
    const expense = await create(call, a.cookie);
    const path = `/api/expenses/${String(expense.id)}`;

    expect((await call("GET", "/api/expenses", { cookie: viewer })).status).toBe(200);
    expect((await call("GET", path, { cookie: viewer })).status).toBe(200);
    expect((await call("POST", "/api/expenses", { cookie: viewer, body: VALID })).status).toBe(403);
    expect((await call("PATCH", path, { cookie: viewer, body: { amountMinor: "1" } })).status).toBe(403);
    expect((await call("DELETE", path, { cookie: viewer })).status).toBe(403);
    expect(memory.rowsOf(a.companyId)).toHaveLength(1);
  });

  it("deleting needs DELETE: a role with EDIT only can create and update but not delete", async () => {
    const { world, call, tenant, member, memory } = bootstrap();
    const a = await tenant("Company A", "+998901000001");
    setFinance(world, a.companyId, "DRIVER", { VIEW: true, EDIT: true, DELETE: false });
    const editor = await member(a.companyId, "DRIVER", "+998901000010");

    const expense = await create(call, editor);
    const path = `/api/expenses/${String(expense.id)}`;
    expect((await call("PATCH", path, { cookie: editor, body: { description: "Edited" } })).status).toBe(200);

    const refused = await call("DELETE", path, { cookie: editor });
    expect(refused.status).toBe(403);
    expect(errorCode(await bodyOf(refused))).toBe("FORBIDDEN");
    expect(memory.rowsOf(a.companyId)).toHaveLength(1);

    expect((await call("DELETE", path, { cookie: a.cookie })).status).toBe(200);
    expect(memory.rowsOf(a.companyId)).toHaveLength(0);
  });

  it("rejects a cross-site write with BAD_ORIGIN", async () => {
    const { call, tenant, memory } = bootstrap();
    const a = await tenant("Company A", "+998901000001");
    const response = await call("POST", "/api/expenses", { cookie: a.cookie, body: VALID, origin: "http://evil.example" });
    expect(response.status).toBe(403);
    expect(errorCode(await bodyOf(response))).toBe("BAD_ORIGIN");
    expect(memory.rowsOf(a.companyId)).toHaveLength(0);
  });
});

describe("expenses: requireWritable (402 when the subscription is expired)", () => {
  it("blocks create, update and delete with 402 but keeps reads working", async () => {
    const { call, tenant, memory } = bootstrap();
    const a = await tenant("Company A", "+998901000001");
    const expense = await create(call, a.cookie);
    const path = `/api/expenses/${String(expense.id)}`;

    gate.expired.add(a.companyId);

    expect((await call("GET", "/api/expenses", { cookie: a.cookie })).status).toBe(200);
    expect((await call("GET", path, { cookie: a.cookie })).status).toBe(200);

    const post = await call("POST", "/api/expenses", { cookie: a.cookie, body: VALID });
    expect(post.status).toBe(402);
    expect(errorCode(await bodyOf(post))).toBe("SUBSCRIPTION_EXPIRED");
    expect((await call("PATCH", path, { cookie: a.cookie, body: { amountMinor: "1" } })).status).toBe(402);
    expect((await call("DELETE", path, { cookie: a.cookie })).status).toBe(402);

    const rows = memory.rowsOf(a.companyId);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.amountMinor).toBe(150_000n);
  });

  it("only the expired company is blocked", async () => {
    const { call, tenant } = bootstrap();
    const a = await tenant("Company A", "+998901000001");
    const b = await tenant("Company B", "+998901000002");
    gate.expired.add(a.companyId);

    expect((await call("POST", "/api/expenses", { cookie: a.cookie, body: VALID })).status).toBe(402);
    expect((await call("POST", "/api/expenses", { cookie: b.cookie, body: VALID })).status).toBe(201);
  });

  it("checks the permission before the subscription: a forbidden role gets 403, not 402", async () => {
    const { world, call, tenant, member } = bootstrap();
    const a = await tenant("Company A", "+998901000001");
    setFinance(world, a.companyId, "DRIVER", { VIEW: true, EDIT: false, DELETE: false });
    const viewer = await member(a.companyId, "DRIVER", "+998901000010");
    gate.expired.add(a.companyId);

    expect((await call("POST", "/api/expenses", { cookie: viewer, body: VALID })).status).toBe(403);
  });
});