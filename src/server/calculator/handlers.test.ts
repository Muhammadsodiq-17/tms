import { beforeEach, describe, expect, it } from "vitest";
import type { ListQuery, Page } from "@/server/domain/ports";
import type { RoutingProvider } from "@/server/routing/provider";
import { APP_URL, bodyOf, createTestWorld, jsonRequest } from "../../../tests/helpers/memory";
import {
  handleCreateRateCard,
  handleDeleteRateCard,
  handleEstimate,
  handleGetRateCard,
  handleListRateCards,
  handleUpdateRateCard,
} from "./handlers";
import type { CalculatorDeps, RateCardRecord, RateCardRepo, RateRefName } from "./ports";

type Json = Record<string, unknown>;
const json = (value: unknown): Json => value as Json;
const errorCode = async (response: Response): Promise<unknown> => json((await bodyOf(response)).error).code;

/** cuid-shaped, in case the id validator is strict. */
const fakeId = (n: number): string => `c${String(n).padStart(24, "0")}`;
const CLIENT = fakeId(1);
const MISSING = fakeId(99);

function createMemoryRateCardRepo(now: () => Date) {
  const rows: Array<{ companyId: string; record: RateCardRecord }> = [];
  const known = new Set<string>();
  let counter = 0;
  const refKey = (companyId: string, kind: RateRefName, id: string): string => `${companyId}:${kind}:${id}`;

  const repo: RateCardRepo = {
    async list(companyId: string, query: ListQuery): Promise<Page<RateCardRecord>> {
      let items = rows.filter((row) => row.companyId === companyId).map((row) => row.record);
      if (query.status === "active") items = items.filter((item) => item.isActive);
      if (query.status === "archived") items = items.filter((item) => !item.isActive);
      if (query.q !== null) {
        const needle = query.q.toLowerCase();
        items = items.filter((item) => item.name.toLowerCase().includes(needle));
      }
      items = [...items].sort(
        (a, b) => Number(b.isActive) - Number(a.isActive) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
      );
      return { items: items.slice(query.offset, query.offset + query.limit), total: items.length };
    },
    async find(companyId, id) {
      return rows.find((row) => row.companyId === companyId && row.record.id === id)?.record ?? null;
    },
    async listActive(companyId) {
      return rows.filter((row) => row.companyId === companyId && row.record.isActive).map((row) => row.record);
    },
    async missingRefs(companyId, refs) {
      const missing: RateRefName[] = [];
      if (refs.clientId !== null && !known.has(refKey(companyId, "client", refs.clientId))) missing.push("client");
      if (refs.cargoCategoryId !== null && !known.has(refKey(companyId, "cargoCategory", refs.cargoCategoryId))) {
        missing.push("cargoCategory");
      }
      if (refs.vehicleKindId !== null && !known.has(refKey(companyId, "vehicleKind", refs.vehicleKindId))) {
        missing.push("vehicleKind");
      }
      return missing;
    },
    async create(companyId, input) {
      counter += 1;
      const record: RateCardRecord = {
        ...input,
        id: fakeId(1000 + counter),
        clientName: null,
        // Strictly increasing, so "newest wins" is deterministic even with a frozen test clock.
        createdAt: new Date(now().getTime() + counter),
      };
      rows.push({ companyId, record });
      return record;
    },
    async update(companyId, id, patch) {
      const row = rows.find((entry) => entry.companyId === companyId && entry.record.id === id);
      if (row === undefined) return null;
      row.record = { ...row.record, ...patch };
      return row.record;
    },
    async delete(companyId, id) {
      const index = rows.findIndex((row) => row.companyId === companyId && row.record.id === id);
      if (index < 0) return false;
      rows.splice(index, 1);
      return true;
    },
  };

  return {
    repo,
    count: (): number => rows.length,
    seedRef(companyId: string, kind: RateRefName, id: string): void {
      known.add(refKey(companyId, kind, id));
    },
  };
}

async function setup() {
  const world = createTestWorld();
  const memory = createMemoryRateCardRepo(world.deps.now);
  const routingState = { fail: false, meters: 40_000 };
  const provider = {
    name: "test-routing",
    async distanceMeters(): Promise<number> {
      if (routingState.fail) throw new Error("routing down");
      return routingState.meters;
    },
  };
  const deps: CalculatorDeps = {
    sessions: world.deps.sessions,
    users: world.deps.users,
    engine: world.deps.engine,
    now: world.deps.now,
    appUrl: APP_URL,
    rateCards: memory.repo,
    routing: provider as unknown as RoutingProvider,
  };
  const acme = world.addCompany("Acme", "+998901000001");
  const other = world.addCompany("Other", "+998902000002");
  const driver = world.addUser({ companyId: acme.companyId, role: "DRIVER", phone: "+998903000003" });
  return {
    world,
    memory,
    routingState,
    deps,
    acme: { ...acme, cookie: await world.cookieFor(acme.ownerId) },
    other: { ...other, cookie: await world.cookieFor(other.ownerId) },
    driverCookie: await world.cookieFor(driver.id),
  };
}

type Setup = Awaited<ReturnType<typeof setup>>;
let t: Setup;

beforeEach(async () => {
  t = await setup();
});

const BASE_CARD = {
  name: "Base",
  currency: "UZS",
  basePriceMinor: "100000",
  pricePerKmMinor: "5000",
  pricePerKgMinor: "100",
  minPriceMinor: "0",
};

const create = (body: unknown, cookie: string = t.acme.cookie): Promise<Response> =>
  handleCreateRateCard(jsonRequest("POST", "/api/calculator/rate-cards", { body, cookie }), t.deps);

const estimate = (body: unknown, cookie: string = t.acme.cookie): Promise<Response> =>
  handleEstimate(jsonRequest("POST", "/api/calculator/estimate", { body, cookie }), t.deps);

const list = (cookie: string = t.acme.cookie, query = ""): Promise<Response> =>
  handleListRateCards(jsonRequest("GET", `/api/calculator/rate-cards${query}`, { cookie }), t.deps);

const getCard = (id: string, cookie: string = t.acme.cookie): Promise<Response> =>
  handleGetRateCard(jsonRequest("GET", `/api/calculator/rate-cards/${id}`, { cookie }), t.deps, id);

const patch = (id: string, body: unknown, cookie: string = t.acme.cookie): Promise<Response> =>
  handleUpdateRateCard(jsonRequest("PATCH", `/api/calculator/rate-cards/${id}`, { body, cookie }), t.deps, id);

const remove = (id: string, cookie: string = t.acme.cookie): Promise<Response> =>
  handleDeleteRateCard(jsonRequest("DELETE", `/api/calculator/rate-cards/${id}`, { cookie }), t.deps, id);

async function createdId(body: unknown, cookie: string = t.acme.cookie): Promise<string> {
  const response = await create(body, cookie);
  expect(response.status).toBe(201);
  return String(json((await bodyOf(response)).rateCard).id);
}

describe("access control", () => {
  it("rejects every route without a session", async () => {
    expect((await list("")).status).toBe(401);
    expect((await create(BASE_CARD, "")).status).toBe(401);
    expect((await estimate({ weightKg: 1, distanceKm: "1" }, "")).status).toBe(401);
    expect((await getCard(CLIENT, "")).status).toBe(401);
  });

  it("refuses a role without FINANCE access", async () => {
    expect((await list(t.driverCookie)).status).toBe(403);
    expect((await create(BASE_CARD, t.driverCookie)).status).toBe(403);
    expect((await estimate({ weightKg: 1, distanceKm: "1" }, t.driverCookie)).status).toBe(403);
  });

  it("rejects a foreign origin on every POST, PATCH and DELETE", async () => {
    const id = await createdId(BASE_CARD);
    const evil = { cookie: t.acme.cookie, origin: "https://evil.example" };
    const created = await handleCreateRateCard(jsonRequest("POST", "/x", { ...evil, body: BASE_CARD }), t.deps);
    const estimated = await handleEstimate(jsonRequest("POST", "/x", { ...evil, body: { weightKg: 1, distanceKm: "1" } }), t.deps);
    const patched = await handleUpdateRateCard(jsonRequest("PATCH", "/x", { ...evil, body: { name: "Z" } }), t.deps, id);
    const deleted = await handleDeleteRateCard(jsonRequest("DELETE", "/x", evil), t.deps, id);
    for (const response of [created, estimated, patched, deleted]) {
      expect(response.status).toBe(403);
      expect(await errorCode(response)).toBe("BAD_ORIGIN");
    }
    expect(t.memory.count()).toBe(1);
  });
});

describe("rate cards", () => {
  it("creates a card and returns amounts as decimal strings", async () => {
    const response = await create({ ...BASE_CARD, validFrom: "2026-12-01", validTo: "2026-12-31" });
    expect(response.status).toBe(201);
    const card = json((await bodyOf(response)).rateCard);
    expect(card.basePriceMinor).toBe("100000");
    expect(typeof card.pricePerKmMinor).toBe("string");
    expect(card.validFrom).toBe("2026-12-01");
    expect(card.validTo).toBe("2026-12-31");
    expect(card.isActive).toBe(true);
  });

  it("never accepts a company id from the body", async () => {
    const response = await create({ ...BASE_CARD, companyId: t.other.companyId });
    expect(response.status).toBe(400);
    expect(await errorCode(response)).toBe("VALIDATION_FAILED");
    expect(t.memory.count()).toBe(0);
  });

  it("validates amounts, pricing, window and references", async () => {
    const decimal = await create({ ...BASE_CARD, basePriceMinor: "1.5" });
    expect(decimal.status).toBe(400);
    expect(await errorCode(decimal)).toBe("VALIDATION_FAILED");

    const empty = await create({ name: "Empty", currency: "UZS" });
    expect(empty.status).toBe(400);
    expect(await errorCode(empty)).toBe("EMPTY_PRICING");

    const range = await create({ ...BASE_CARD, validFrom: "2026-12-31", validTo: "2026-12-01" });
    expect(range.status).toBe(400);
    expect(await errorCode(range)).toBe("INVALID_RANGE");

    const client = await create({ ...BASE_CARD, clientId: MISSING });
    expect(client.status).toBe(400);
    expect(await errorCode(client)).toBe("CLIENT_NOT_FOUND");
    expect(t.memory.count()).toBe(0);
  });

  it("lists only the caller's company", async () => {
    await createdId({ ...BASE_CARD, name: "Mine" });
    await createdId({ ...BASE_CARD, name: "Theirs" }, t.other.cookie);
    const body = await bodyOf(await list());
    expect(body.total).toBe(1);
    expect((body.items as unknown[]).map((item) => json(item).name)).toEqual(["Mine"]);
  });

  it("hides another company's card on get, patch and delete", async () => {
    const id = await createdId(BASE_CARD, t.other.cookie);
    expect((await getCard(id)).status).toBe(404);
    expect((await patch(id, { name: "Hijack" })).status).toBe(404);
    expect((await remove(id)).status).toBe(404);
    expect(t.memory.count()).toBe(1);
  });

  it("patches a card but refuses a currency change and an empty patch", async () => {
    const id = await createdId(BASE_CARD);
    const renamed = await patch(id, { name: "Renamed" });
    expect(renamed.status).toBe(200);
    expect(json((await bodyOf(renamed)).rateCard).name).toBe("Renamed");

    const currency = await patch(id, { currency: "USD" });
    expect(currency.status).toBe(400);
    expect(await errorCode(currency)).toBe("VALIDATION_FAILED");

    const empty = await patch(id, {});
    expect(empty.status).toBe(400);
  });

  it("deletes a card once", async () => {
    const id = await createdId(BASE_CARD);
    const first = await remove(id);
    expect(first.status).toBe(200);
    expect(await bodyOf(first)).toEqual({ ok: true });
    expect((await remove(id)).status).toBe(404);
  });
});

describe("estimate", () => {
  it("prices a manual distance: base + perKm x km + perKg x kg", async () => {
    await createdId(BASE_CARD);
    const response = await estimate({ weightKg: 200, distanceKm: "12.5" });
    expect(response.status).toBe(200);
    const result = json((await bodyOf(response)).estimate);
    const breakdown = json(result.breakdown);
    expect(breakdown.baseMinor).toBe("100000");
    expect(breakdown.distanceMinor).toBe("62500");
    expect(breakdown.weightMinor).toBe("20000");
    expect(breakdown.totalMinor).toBe("182500");
    expect(breakdown.minimumApplied).toBe(false);
    expect(result.distanceMeters).toBe(12_500);
    expect(result.distanceSource).toBe("MANUAL");
    expect(result.routingProvider).toBeNull();
  });

  it("charges the minimum price when the subtotal is lower", async () => {
    await createdId({ name: "Min", currency: "UZS", minPriceMinor: "500000" });
    const result = json((await bodyOf(await estimate({ weightKg: 10, distanceKm: "1" }))).estimate);
    const breakdown = json(result.breakdown);
    expect(breakdown.subtotalMinor).toBe("0");
    expect(breakdown.totalMinor).toBe("500000");
    expect(breakdown.minimumApplied).toBe(true);
  });

  it("takes the distance from the routing provider when two points are given", async () => {
    await createdId(BASE_CARD);
    const response = await estimate({
      weightKg: 100,
      origin: { lat: 41.3, lng: 69.2 },
      destination: { lat: 39.6, lng: 66.9 },
    });
    expect(response.status).toBe(200);
    const result = json((await bodyOf(response)).estimate);
    expect(result.distanceSource).toBe("ROUTING");
    expect(result.routingProvider).toBe("test-routing");
    expect(result.distanceMeters).toBe(40_000);
    expect(json(result.breakdown).totalMinor).toBe("310000");
  });

  it("requires exactly one distance source", async () => {
    await createdId(BASE_CARD);
    const both = await estimate({
      weightKg: 1,
      distanceKm: "5",
      origin: { lat: 41.3, lng: 69.2 },
      destination: { lat: 39.6, lng: 66.9 },
    });
    expect(both.status).toBe(400);
    expect(await errorCode(both)).toBe("VALIDATION_FAILED");
    expect((await estimate({ weightKg: 1 })).status).toBe(400);
    expect((await estimate({ weightKg: 1, origin: { lat: 41.3, lng: 69.2 } })).status).toBe(400);
  });

  it("answers 404 NO_RATE_CARD when nothing applies, even if routing is down", async () => {
    t.routingState.fail = true;
    const response = await estimate({
      weightKg: 1,
      origin: { lat: 41.3, lng: 69.2 },
      destination: { lat: 39.6, lng: 66.9 },
    });
    expect(response.status).toBe(404);
    expect(await errorCode(response)).toBe("NO_RATE_CARD");
  });

  it("answers 502 ROUTING_UNAVAILABLE when the provider fails", async () => {
    await createdId(BASE_CARD);
    t.routingState.fail = true;
    const failed = await estimate({
      weightKg: 1,
      origin: { lat: 41.3, lng: 69.2 },
      destination: { lat: 39.6, lng: 66.9 },
    });
    expect(failed.status).toBe(502);
    expect(await errorCode(failed)).toBe("ROUTING_UNAVAILABLE");

    t.routingState.fail = false;
    t.routingState.meters = -5;
    const invalid = await estimate({
      weightKg: 1,
      origin: { lat: 41.3, lng: 69.2 },
      destination: { lat: 39.6, lng: 66.9 },
    });
    expect(invalid.status).toBe(502);
  });

  it("prefers the more specific card and falls back to the general one", async () => {
    t.memory.seedRef(t.acme.companyId, "client", CLIENT);
    await createdId({ ...BASE_CARD, name: "General", basePriceMinor: "100000", pricePerKmMinor: "0", pricePerKgMinor: "0" });
    await createdId({
      ...BASE_CARD,
      name: "Client card",
      clientId: CLIENT,
      basePriceMinor: "200000",
      pricePerKmMinor: "0",
      pricePerKgMinor: "0",
    });

    const withClient = json((await bodyOf(await estimate({ weightKg: 1, distanceKm: "1", clientId: CLIENT }))).estimate);
    expect(json(withClient.card).name).toBe("Client card");
    expect(withClient.eligibleCards).toBe(2);

    const without = json((await bodyOf(await estimate({ weightKg: 1, distanceKm: "1" }))).estimate);
    expect(json(without.card).name).toBe("General");
    expect(without.eligibleCards).toBe(1);
  });

  it("breaks a specificity tie with the newest card", async () => {
    const flat = { pricePerKmMinor: "0", pricePerKgMinor: "0" };
    await createdId({ ...BASE_CARD, ...flat, name: "Old", basePriceMinor: "100000" });
    await createdId({ ...BASE_CARD, ...flat, name: "New", basePriceMinor: "150000" });
    const result = json((await bodyOf(await estimate({ weightKg: 1, distanceKm: "1" }))).estimate);
    expect(json(result.card).name).toBe("New");
    expect(json(result.breakdown).totalMinor).toBe("150000");
  });

  it("only compares cards in the requested currency and never converts", async () => {
    await createdId({ ...BASE_CARD, name: "Som", currency: "UZS" });
    await createdId({ ...BASE_CARD, name: "Dollar", currency: "USD", basePriceMinor: "5000" });
    const usd = json((await bodyOf(await estimate({ weightKg: 1, distanceKm: "1", currency: "USD" }))).estimate);
    expect(json(usd.card).name).toBe("Dollar");
    expect(json(usd.breakdown).currency).toBe("USD");
    const eur = await estimate({ weightKg: 1, distanceKm: "1", currency: "EUR" });
    expect(eur.status).toBe(404);
  });

  it("respects the validity window for the requested day", async () => {
    await createdId({ ...BASE_CARD, validFrom: "2026-12-01", validTo: "2026-12-31" });
    expect((await estimate({ weightKg: 1, distanceKm: "1" })).status).toBe(404);
    const later = await estimate({ weightKg: 1, distanceKm: "1", date: "2026-12-05" });
    expect(later.status).toBe(200);
    expect(json(json((await bodyOf(later)).estimate)).priceDate).toBe("2026-12-05");
  });

  it("ignores inactive cards and other companies' cards", async () => {
    const id = await createdId(BASE_CARD);
    await createdId({ ...BASE_CARD, name: "Theirs" }, t.other.cookie);
    expect((await patch(id, { isActive: false })).status).toBe(200);
    expect((await estimate({ weightKg: 1, distanceKm: "1" })).status).toBe(404);
  });

  it("stores nothing", async () => {
    await createdId(BASE_CARD);
    await estimate({ weightKg: 1, distanceKm: "1" });
    expect(t.memory.count()).toBe(1);
  });

  it("rejects an unknown client reference", async () => {
    await createdId(BASE_CARD);
    const response = await estimate({ weightKg: 1, distanceKm: "1", clientId: MISSING });
    expect(response.status).toBe(400);
    expect(await errorCode(response)).toBe("CLIENT_NOT_FOUND");
  });
});