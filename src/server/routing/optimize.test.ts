import { afterEach, describe, expect, it, vi } from "vitest";
import { MAX_STOPS, optimizeRoute, type OptimizeDeps, type Stop } from "./optimize";
import { createRoutingProvider } from "./provider";
import { createStubRoutingProvider } from "./stub";

const stop = (id: string, lng: number, lat = 0): Stop => ({ id, point: { lat, lng } });

const deps: OptimizeDeps = {
  provider: createStubRoutingProvider(),
  hasRouting: async (companyId) => companyId === "company-a",
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("optimizeRoute add-on gate", () => {
  it("refuses a company without ROUTING and never calls the provider", async () => {
    const distanceMeters = vi.fn(async () => 0);
    const route = vi.fn(async () => ({ legs: [], totalMeters: 0 }));
    const closed: OptimizeDeps = {
      provider: { name: "stub", distanceMeters, route },
      hasRouting: async () => false,
    };
    await expect(
      optimizeRoute(closed, "company-a", { start: stop("s", 0), stops: [stop("a", 1)] }),
    ).rejects.toMatchObject({ status: 403, code: "ADDON_REQUIRED" });
    expect(distanceMeters).not.toHaveBeenCalled();
    expect(route).not.toHaveBeenCalled();
  });

  it("checks the add-on of the calling company only", async () => {
    const input = { start: stop("s", 0), stops: [stop("a", 1)] };
    await expect(optimizeRoute(deps, "company-a", input)).resolves.toMatchObject({ order: ["a"] });
    await expect(optimizeRoute(deps, "company-b", input)).rejects.toMatchObject({ code: "ADDON_REQUIRED" });
  });
});

describe("optimizeRoute ordering", () => {
  it("visits the nearest stop next and adds up the legs", async () => {
    const result = await optimizeRoute(deps, "company-a", {
      start: stop("s", 0),
      stops: [stop("c", 3), stop("a", 1), stop("b", 2)],
    });
    expect(result.order).toEqual(["a", "b", "c"]);
    expect(result.legs.map((leg) => `${leg.fromId}-${leg.toId}`)).toEqual(["s-a", "a-b", "b-c"]);
    expect(result.totalMeters).toBe(433_659);
  });

  it("keeps the input order on equal distances", async () => {
    const result = await optimizeRoute(deps, "company-a", {
      start: stop("s", 0),
      stops: [stop("east", 1), stop("west", -1)],
    });
    expect(result.order).toEqual(["east", "west"]);
  });

  it.each([
    ["NO_STOPS", []],
    ["TOO_MANY_STOPS", Array.from({ length: MAX_STOPS + 1 }, (_, index) => stop(`p${index}`, index))],
    ["DUPLICATE_STOP", [stop("a", 1), stop("a", 2)]],
    ["INVALID_POINT", [stop("a", 181)]],
  ])("rejects bad input with %s", async (code, stops) => {
    await expect(
      optimizeRoute(deps, "company-a", { start: stop("s", 0), stops }),
    ).rejects.toMatchObject({ status: 400, code });
  });
});

describe("routing provider", () => {
  it("gives a deterministic, symmetric distance in whole metres", async () => {
    const provider = createStubRoutingProvider();
    const from = { lat: 0, lng: 0 };
    const to = { lat: 0, lng: 1 };
    expect(await provider.distanceMeters(from, to)).toBe(144_553);
    expect(await provider.distanceMeters(to, from)).toBe(144_553);
    expect(await provider.distanceMeters(from, from)).toBe(0);
  });

  it("makes no outbound request", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    await optimizeRoute(deps, "company-a", { start: stop("s", 0), stops: [stop("a", 1), stop("b", 2)] });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("refuses live mode until it is documented", () => {
    expect(createRoutingProvider("stub").name).toBe("stub");
    expect(() => createRoutingProvider("live")).toThrow(/documentation/);
  });
});
