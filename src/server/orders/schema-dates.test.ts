import { describe, expect, it } from "vitest";
import { updateOrderSchema } from "./schema";

const ok = (plannedPickupAt: string) => updateOrderSchema.safeParse({ plannedPickupAt }).success;

describe("order date range", () => {
  it("accepts 2000-2100 only", () => {
    expect(ok("2026-05-01T10:00:00.000Z")).toBe(true);
    expect(ok("1999-05-01T10:00:00.000Z")).toBe(false);
    expect(ok("2101-05-01T10:00:00.000Z")).toBe(false);
  });
});
