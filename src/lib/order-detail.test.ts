import { describe, expect, it } from "vitest";
import { orderMessages } from "@/lib/i18n/order-messages";
import { eventText, pickByPrefix, statusActionsOf, withCurrent } from "./order-detail";

const o = orderMessages.en;
const label = (status: string): string => `<${status}>`;

describe("eventText", () => {
  it("shows both sides of a status change", () => {
    const text = eventText({ type: "STATUS_CHANGE", fromStatus: "NEW", toStatus: "ASSIGNED", note: null }, o, label);
    expect(text).toContain("<NEW>");
    expect(text).toContain("<ASSIGNED>");
    expect(text).not.toContain("{");
  });

  it("puts the note of an assignment into its sentence", () => {
    const text = eventText({ type: "ASSIGNMENT", fromStatus: null, toStatus: null, note: "01A123AA / Ali" }, o, label);
    expect(text).toContain("01A123AA / Ali");
    expect(text).not.toContain("{");
  });

  it("shows a created event with no note as its plain label", () => {
    expect(eventText({ type: "CREATED", fromStatus: null, toStatus: "NEW", note: null }, o, label)).toBe(o["event.CREATED"]);
  });

  it("appends a note to other events", () => {
    expect(eventText({ type: "NOTE", fromStatus: null, toStatus: null, note: "Gate 4" }, o, label)).toBe(`${o["event.NOTE"]}: Gate 4`);
  });

  it("falls back to the code of a type without a label", () => {
    expect(eventText({ type: "NO_SUCH_EVENT" as never, fromStatus: null, toStatus: null, note: null }, o, label)).toBe("NO_SUCH_EVENT");
  });
});

describe("statusActionsOf", () => {
  it("keeps the order of the steps and their labels", () => {
    expect(statusActionsOf(["LOADING", "CANCELLED"], o)).toEqual([
      { status: "LOADING", label: o["statusAction.LOADING"] },
      { status: "CANCELLED", label: o["statusAction.CANCELLED"] },
    ]);
  });

  it("drops a step that has no label", () => {
    expect(statusActionsOf(["PAID"], o)).toEqual([]);
  });
});

describe("pickByPrefix", () => {
  it("returns only the codes that have a text", () => {
    expect(pickByPrefix({ "documents.type.CMR": "CMR", "documents.type.TTN": "TTN" }, "documents.type.", ["CMR", "INVOICE"])).toEqual({ CMR: "CMR" });
  });
});

describe("withCurrent", () => {
  const free = [{ id: "v2", label: "02B" }];

  it("adds the chosen one in front when it is not free", () => {
    expect(withCurrent(free, { id: "v1", label: "01A" })).toEqual([{ id: "v1", label: "01A" }, { id: "v2", label: "02B" }]);
  });

  it("does not repeat one that is already in the list, and ignores no choice", () => {
    expect(withCurrent(free, { id: "v2", label: "02B" })).toEqual(free);
    expect(withCurrent(free, { id: null, label: null })).toEqual(free);
  });
});