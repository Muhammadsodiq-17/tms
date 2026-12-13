import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RoutingProvider } from "@/server/routing/provider";
import { APP_URL, bodyOf, createTestWorld, jsonRequest } from "../../../tests/helpers/memory";
import { handleCreateRateCard, handleDeleteRateCard, handleEstimate, handleListRateCards, handleUpdateRateCard } from "./handlers";
import type { CalculatorDeps, RateCardRepo } from "./ports";

// The real gate (assertWritable) is covered by the plans tests. Here only the wiring is under test:
// every write handler must call requireWritable with the verified company, and reads and estimates must not.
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

const repo: RateCardRepo = {
  async list() {
    return { items: [], total: 0 };
  },
  async find() {
    return null;
  },
  async listActive() {
    return [];
  },
  async missingRefs() {
    return [];
  },
  async create(_companyId, input) {
    return { ...input, id: "card_1", clientName: null, createdAt: new Date() };
  },
  async update() {
    return null;
  },
  async delete() {
    return false;
  },
};

const provider = {
  name: "test-routing",
  async distanceMeters(): Promise<number> {
    return 1000;
  },
};

function bootstrap() {
  const world = createTestWorld();
  const deps: CalculatorDeps = {
    sessions: world.deps.sessions,
    users: world.deps.users,
    engine: world.deps.engine,
    now: world.deps.now,
    appUrl: APP_URL,
    rateCards: repo,
    routing: provider as unknown as RoutingProvider,
  };
  async function tenant(name: string, phone: string) {
    const { companyId, ownerId } = world.addCompany(name, phone);
    return { companyId, cookie: await world.cookieFor(ownerId) };
  }
  return { deps, tenant };
}

const CARD = { name: "Base", currency: "UZS", basePriceMinor: "100000" };
const code = async (response: Response): Promise<unknown> => ((await bodyOf(response)).error as { code?: string } | undefined)?.code;

describe("calculator: requireWritable (402 when the subscription is expired)", () => {
  it("blocks create, update and delete with 402 but keeps reads and estimates working", async () => {
    const { deps, tenant } = bootstrap();
    const a = await tenant("Company A", "+998901000001");
    gate.expired.add(a.companyId);

    const list = await handleListRateCards(jsonRequest("GET", "/api/calculator/rate-cards", { cookie: a.cookie }), deps);
    expect(list.status).toBe(200);

    const create = await handleCreateRateCard(jsonRequest("POST", "/api/calculator/rate-cards", { cookie: a.cookie, body: CARD }), deps);
    expect(create.status).toBe(402);
    expect(await code(create)).toBe("SUBSCRIPTION_EXPIRED");

    const patch = await handleUpdateRateCard(
      jsonRequest("PATCH", "/api/calculator/rate-cards/card_1", { cookie: a.cookie, body: { name: "X" } }),
      deps,
      "card_1",
    );
    expect(patch.status).toBe(402);

    const remove = await handleDeleteRateCard(jsonRequest("DELETE", "/api/calculator/rate-cards/card_1", { cookie: a.cookie }), deps, "card_1");
    expect(remove.status).toBe(402);

    // The estimate stores nothing, so it is never blocked: with no cards it answers 404 NO_RATE_CARD, not 402.
    const estimate = await handleEstimate(
      jsonRequest("POST", "/api/calculator/estimate", { cookie: a.cookie, body: { weightKg: 1, distanceKm: "1" } }),
      deps,
    );
    expect(estimate.status).toBe(404);
    expect(await code(estimate)).toBe("NO_RATE_CARD");
  });

  it("only the expired company is blocked", async () => {
    const { deps, tenant } = bootstrap();
    const a = await tenant("Company A", "+998901000001");
    const b = await tenant("Company B", "+998901000002");
    gate.expired.add(a.companyId);

    const blocked = await handleCreateRateCard(jsonRequest("POST", "/api/calculator/rate-cards", { cookie: a.cookie, body: CARD }), deps);
    const allowed = await handleCreateRateCard(jsonRequest("POST", "/api/calculator/rate-cards", { cookie: b.cookie, body: CARD }), deps);
    expect(blocked.status).toBe(402);
    expect(allowed.status).toBe(201);
  });
});