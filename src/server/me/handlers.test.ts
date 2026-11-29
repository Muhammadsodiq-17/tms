import { describe, expect, it } from "vitest";
import { bodyOf, createTestWorld, jsonRequest, type TestWorld } from "../../../tests/helpers/memory";
import { handleGetPreferences, handleUpdatePreferences } from "./handlers";

function read(world: TestWorld, cookie: string | undefined): Promise<Response> {
  return handleGetPreferences(jsonRequest("GET", "/api/me/preferences", { cookie }), world.deps);
}

function patch(world: TestWorld, cookie: string | undefined, body: unknown): Promise<Response> {
  return handleUpdatePreferences(jsonRequest("PATCH", "/api/me/preferences", { body, cookie }), world.deps);
}

async function prefsOf(response: Response): Promise<Record<string, unknown>> {
  return (await bodyOf(response)).preferences as Record<string, unknown>;
}

describe("GET /api/me/preferences", () => {
  it("answers 401 to anonymous callers", async () => {
    const world = createTestWorld();
    expect((await read(world, undefined)).status).toBe(401);
    expect((await patch(world, undefined, { theme: "dark" })).status).toBe(401);
  });

  it("defaults to the user's locale, the system theme and the company base currency", async () => {
    const world = createTestWorld();
    const { ownerId } = world.addCompany("A", "+998900000001");
    expect(await prefsOf(await read(world, await world.cookieFor(ownerId)))).toEqual({
      locale: "uz",
      theme: "system",
      currencyView: "UZS",
    });
  });

  it("works for a company-less SUPERADMIN", async () => {
    const world = createTestWorld();
    const admin = world.addUser({ companyId: null, role: "SUPERADMIN", phone: "+998900000099" });
    expect((await prefsOf(await read(world, await world.cookieFor(admin.id)))).currencyView).toBe("UZS");
  });

  it("refuses a blocked user", async () => {
    const world = createTestWorld();
    const { companyId } = world.addCompany("A", "+998900000001");
    const staff = world.addUser({ companyId, role: "STAFF", phone: "+998900000002" });
    const cookie = await world.cookieFor(staff.id);
    const stored = world.users.get(staff.id);
    if (stored === undefined) throw new Error("missing");
    stored.status = "BLOCKED";
    expect((await read(world, cookie)).status).toBe(403);
  });
});

describe("PATCH /api/me/preferences", () => {
  it("saves locale, theme and currency view and reads them back", async () => {
    const world = createTestWorld();
    const { ownerId } = world.addCompany("A", "+998900000001");
    const cookie = await world.cookieFor(ownerId);
    const response = await patch(world, cookie, { locale: "ru", theme: "dark", currencyView: "USD" });
    expect(response.status).toBe(200);
    expect(await prefsOf(response)).toEqual({ locale: "ru", theme: "dark", currencyView: "USD" });
    expect(world.users.get(ownerId)?.locale).toBe("ru");
    expect(await prefsOf(await read(world, cookie))).toEqual({ locale: "ru", theme: "dark", currencyView: "USD" });
  });

  it("keeps fields that are not in the patch", async () => {
    const world = createTestWorld();
    const { ownerId } = world.addCompany("A", "+998900000001");
    const cookie = await world.cookieFor(ownerId);
    await patch(world, cookie, { theme: "light", currencyView: "EUR" });
    expect(await prefsOf(await patch(world, cookie, { theme: "dark" }))).toEqual({
      locale: "uz",
      theme: "dark",
      currencyView: "EUR",
    });
  });

  it.each([{ theme: "blue" }, { currencyView: "GBP" }, { locale: "de" }, {}, { userId: "user_x", theme: "dark" }, { theme: 1 }])(
    "rejects the invalid patch %j",
    async (body) => {
      const world = createTestWorld();
      const { ownerId } = world.addCompany("A", "+998900000001");
      expect((await patch(world, await world.cookieFor(ownerId), body)).status).toBe(400);
    },
  );

  it("rejects a foreign origin", async () => {
    const world = createTestWorld();
    const { ownerId } = world.addCompany("A", "+998900000001");
    const request = jsonRequest("PATCH", "/x", {
      body: { theme: "dark" },
      cookie: await world.cookieFor(ownerId),
      origin: "https://evil.example",
    });
    expect((await handleUpdatePreferences(request, world.deps)).status).toBe(403);
  });

  it("only changes the caller's own preferences (company A cannot write company B)", async () => {
    const world = createTestWorld();
    const a = world.addCompany("A", "+998900000001");
    const b = world.addCompany("B", "+998900000002");
    const cookieA = await world.cookieFor(a.ownerId);
    const cookieB = await world.cookieFor(b.ownerId);

    await patch(world, cookieA, { locale: "en", theme: "dark", currencyView: "RUB" });
    expect(await prefsOf(await read(world, cookieB))).toEqual({ locale: "uz", theme: "system", currencyView: "UZS" });
    expect(world.users.get(b.ownerId)?.locale).toBe("uz");
  });
});