import type { OrderStatus } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { DRIVER_TARGETS, FINANCE_TARGETS, STATUS_FLOW, assertTransition, canTransition, isCancellable, nextStatuses, overdueKind } from "./status";

const ALL: readonly OrderStatus[] = ["NEW", "ASSIGNED", "LOADING", "IN_TRANSIT", "DELIVERED", "INVOICED", "PAID", "CANCELLED"];
const ALLOWED: Record<OrderStatus, OrderStatus[]> = {
  NEW: ["ASSIGNED", "CANCELLED"],
  ASSIGNED: ["LOADING", "CANCELLED"],
  LOADING: ["IN_TRANSIT", "CANCELLED"],
  IN_TRANSIT: ["DELIVERED", "CANCELLED"],
  DELIVERED: ["INVOICED"],
  INVOICED: ["PAID"],
  PAID: [],
  CANCELLED: [],
};

describe("transitions", () => {
  it("allows exactly the documented steps and rejects every other pair", () => {
    for (const from of ALL) {
      for (const to of ALL) expect(canTransition(from, to), `${from} -> ${to}`).toBe(ALLOWED[from].includes(to));
      expect([...nextStatuses(from)]).toEqual(ALLOWED[from]);
    }
  });

  it("walks the whole flow one step at a time", () => {
    for (let index = 0; index < STATUS_FLOW.length - 1; index += 1) {
      const from = STATUS_FLOW[index];
      const to = STATUS_FLOW[index + 1];
      if (from === undefined || to === undefined) throw new Error("flow");
      expect(canTransition(from, to)).toBe(true);
    }
  });

  it("cancels from every state before DELIVERED and never after", () => {
    for (const status of ["NEW", "ASSIGNED", "LOADING", "IN_TRANSIT"] as const) expect(isCancellable(status)).toBe(true);
    for (const status of ["DELIVERED", "INVOICED", "PAID", "CANCELLED"] as const) expect(isCancellable(status)).toBe(false);
  });

  it("rejects skipping, going back and leaving a final state, with the pair in the error", () => {
    for (const [from, to] of [["NEW", "LOADING"], ["ASSIGNED", "NEW"], ["IN_TRANSIT", "ASSIGNED"], ["DELIVERED", "IN_TRANSIT"], ["PAID", "CANCELLED"], ["CANCELLED", "NEW"]] as const) {
      expect(() => assertTransition(from, to)).toThrow(expect.objectContaining({ status: 409, code: "INVALID_TRANSITION", details: { from, to } }));
    }
    expect(() => assertTransition("NEW", "ASSIGNED")).not.toThrow();
  });

  it("limits drivers to three targets and reserves invoicing for finance", () => {
    expect([...DRIVER_TARGETS]).toEqual(["LOADING", "IN_TRANSIT", "DELIVERED"]);
    expect([...FINANCE_TARGETS]).toEqual(["INVOICED", "PAID"]);
  });
});

describe("overdueKind", () => {
  const order = (status: OrderStatus) => ({ status, plannedPickupAt: new Date("2026-12-01T08:00:00Z"), plannedDeliveryAt: new Date("2026-12-02T08:00:00Z") });
  const at = (iso: string): Date => new Date(iso);

  it("is on time up to the planned instants (boundaries are not late)", () => {
    expect(overdueKind(order("NEW"), at("2026-12-01T08:00:00Z"))).toBeNull();
    expect(overdueKind(order("NEW"), at("2026-12-01T08:00:01Z"))).toBe("pickup");
    expect(overdueKind(order("IN_TRANSIT"), at("2026-12-02T08:00:00Z"))).toBeNull();
    expect(overdueKind(order("IN_TRANSIT"), at("2026-12-02T08:00:01Z"))).toBe("delivery");
  });

  it("reports delivery before pickup once both have passed", () => {
    expect(overdueKind(order("ASSIGNED"), at("2026-12-03T00:00:00Z"))).toBe("delivery");
  });

  it("never flags a loaded trip for pickup, nor finished or cancelled orders", () => {
    expect(overdueKind(order("LOADING"), at("2026-12-01T12:00:00Z"))).toBeNull();
    for (const status of ["DELIVERED", "INVOICED", "PAID", "CANCELLED"] as const) expect(overdueKind(order(status), at("2027-01-01T00:00:00Z"))).toBeNull();
  });
});