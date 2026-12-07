import { describe, expect, it } from "vitest";
import { canShare, isDue, mustStopSharing, nextTarget, toKmh } from "./sharing";

describe("driver sharing rules", () => {
  it("shares only while the order is open", () => {
    expect(canShare("IN_TRANSIT")).toBe(true);
    expect(canShare("DELIVERED")).toBe(false);
    expect(canShare("CANCELLED")).toBe(false);
    expect(nextTarget("ASSIGNED")).toBe("LOADING");
  });

  it("stops on refusals, not on server hiccups", () => {
    expect(mustStopSharing(409)).toBe(true);
    expect(mustStopSharing(500)).toBe(false);
  });

  it("limits frequency and converts speed", () => {
    expect(isDue(0, 29_999)).toBe(false);
    expect(isDue(0, 30_000)).toBe(true);
    expect(toKmh(10)).toBe(36);
    expect(toKmh(null)).toBeNull();
  });
});