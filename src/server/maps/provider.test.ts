import { describe, expect, it } from "vitest";
import { createMapProvider } from "./provider";
import { MAP_HEIGHT, MAP_WIDTH } from "./stub";

describe("stub map provider", () => {
  const provider = createMapProvider("stub");

  it("keeps markers inside the canvas with north up", () => {
    const [south, north] = provider.place([
      { id: "1", label: "A", lat: 39.6, lng: 66.9 },
      { id: "2", label: "B", lat: 41.3, lng: 69.3 },
    ]);
    expect(north.y).toBeLessThan(south.y);
    expect(north.x).toBeGreaterThan(south.x);
    for (const marker of [south, north]) {
      expect(marker.x).toBeGreaterThanOrEqual(0);
      expect(marker.x).toBeLessThanOrEqual(MAP_WIDTH);
      expect(marker.y).toBeGreaterThanOrEqual(0);
      expect(marker.y).toBeLessThanOrEqual(MAP_HEIGHT);
    }
  });

  it("centres a single marker and refuses an unknown mode", () => {
    expect(provider.place([{ id: "1", label: "A", lat: 40, lng: 70 }])[0]).toMatchObject({ x: 500, y: 300 });
    expect(() => createMapProvider("live")).toThrow();
  });
});