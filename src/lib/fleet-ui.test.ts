import { describe, expect, it } from "vitest";
import { buildRouteRequest, parseCoordinate } from "./fleet-ui";

describe("route planner input", () => {
  const row = (key: string, lat: string, lng: string) => ({ key, name: "", lat, lng });

  it("reads coordinates with a dot or a comma and checks the range", () => {
    expect(parseCoordinate(" 41,311 ", 90)).toBe(41.311);
    expect(parseCoordinate("-69.28", 180)).toBe(-69.28);
    expect(parseCoordinate("91", 90)).toBeNull();
    expect(parseCoordinate("", 90)).toBeNull();
    expect(parseCoordinate("1e2", 180)).toBeNull();
  });

  it("skips empty rows and keeps row keys as ids", () => {
    const result = buildRouteRequest(row("start", "0", "0"), [row("s1", "", ""), row("s2", "0", "1")]);
    expect(result).toEqual({
      ok: true,
      body: { start: { id: "start", lat: 0, lng: 0 }, stops: [{ id: "s2", lat: 0, lng: 1 }] },
    });
  });

  it("reports a half-filled row and a route without stops", () => {
    expect(buildRouteRequest(row("start", "0", "0"), [row("s1", "1", "")])).toEqual({
      ok: false,
      code: "INVALID_POINT",
    });
    expect(buildRouteRequest(row("start", "0", "0"), [row("s1", "", "")])).toEqual({
      ok: false,
      code: "NO_STOPS",
    });
  });
});