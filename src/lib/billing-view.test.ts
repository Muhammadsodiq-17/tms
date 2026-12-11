import { describe, expect, it } from "vitest";
import { billingMessages } from "@/lib/i18n/billing-messages";
import {
  addOnActions,
  addOnStateLabel,
  bannerView,
  errorText,
  featureLabel,
  formatDate,
  formatMinor,
  planActionFor,
  planPriceLabel,
  type AddOnJson,
  type PlanJson,
} from "./billing-view";

const m = billingMessages.en;

function plan(overrides: Partial<PlanJson> = {}): PlanJson {
  return {
    code: "STARTER",
    name: "Starter",
    maxVehicles: 5,
    maxUsers: 3,
    monthlyPriceMinor: "29000000",
    currency: "UZS",
    features: {},
    selfServe: true,
    current: false,
    ...overrides,
  };
}

function addOn(state: AddOnJson["state"]): AddOnJson {
  return { code: "GPS", name: "GPS", monthlyPriceMinor: "15000000", currency: "UZS", state, activeUntil: null };
}

describe("billing messages", () => {
  const placeholders = (text: string): string[] => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1] ?? "").sort();

  it("has the same keys in uz, ru and en", () => {
    const keys = Object.keys(billingMessages.uz).sort();
    expect(Object.keys(billingMessages.ru).sort()).toEqual(keys);
    expect(Object.keys(billingMessages.en).sort()).toEqual(keys);
  });

  it("uses the same placeholders in every language and leaves no text empty", () => {
    for (const [key, text] of Object.entries(billingMessages.uz)) {
      for (const locale of ["ru", "en"] as const) {
        const other = billingMessages[locale][key as keyof typeof billingMessages.uz];
        expect(other.trim(), `${locale}:${key}`).not.toBe("");
        expect(placeholders(other), `${locale}:${key}`).toEqual(placeholders(text));
      }
    }
  });
});

describe("formatMinor", () => {
  it("formats whole units with the currency code", () => {
    expect(formatMinor("29000000", "UZS", "en")).toBe("290,000 UZS");
    expect(formatMinor("29000000", "UZS", "ru")).toMatch(/^290[\s,.\u00a0]000 UZS$/);
  });

  it("keeps the minor part and handles zero and negative values", () => {
    expect(formatMinor("29050", "USD", "en")).toBe("290.50 USD");
    expect(formatMinor("0", "UZS", "en")).toBe("0 UZS");
    expect(formatMinor("-150", "USD", "en")).toBe("-1.50 USD");
  });

  it("does not lose precision above the safe integer range", () => {
    expect(formatMinor("900719925474099300", "UZS", "en")).toBe("9,007,199,254,740,993 UZS");
  });

  it("returns an empty string for anything that is not an integer string", () => {
    for (const bad of ["", "12.5", "abc", "1e9", "--1"]) expect(formatMinor(bad, "UZS", "en")).toBe("");
  });
});

describe("formatDate", () => {
  it("formats an ISO date in UTC and rejects a bad one", () => {
    expect(formatDate("2026-12-24T12:00:00.000Z", "en")).toBe("Dec 24, 2026");
    expect(formatDate("nope", "en")).toBe("");
  });
});

describe("bannerView", () => {
  it("shows nothing for an active subscription", () => {
    expect(bannerView(m, { kind: "none" }, "en")).toBeNull();
  });

  it("shows the days left as info, and as a warning in the last days", () => {
    expect(bannerView(m, { kind: "trial", daysLeft: 14 }, "en")).toEqual({
      tone: "info",
      kind: "trial",
      text: "Trial: 14 days left.",
      detail: null,
    });
    expect(bannerView(m, { kind: "trial", daysLeft: 3 }, "en")?.tone).toBe("warning");
    expect(bannerView(m, { kind: "trial", daysLeft: 1 }, "en")?.tone).toBe("warning");
  });

  it("shows the expired banner with the end date when there is one", () => {
    const withDate = bannerView(m, { kind: "expired", endedAt: "2026-12-01T00:00:00.000Z" }, "en");
    expect(withDate).toMatchObject({ tone: "danger", kind: "expired", detail: "Ended on: Dec 1, 2026" });
    expect(withDate?.text).toBe(m["banner.expired"]);
    expect(bannerView(m, { kind: "expired", endedAt: null }, "en")?.detail).toBeNull();
  });

  it("is translated", () => {
    expect(bannerView(billingMessages.ru, { kind: "trial", daysLeft: 5 }, "ru")?.text).toContain("5");
  });
});

describe("planPriceLabel and planActionFor", () => {
  it("labels the trial and enterprise plans without a price and builds the others from the API price", () => {
    expect(planPriceLabel(m, plan({ code: "TRIAL", monthlyPriceMinor: "0", selfServe: false }), "en")).toBe("Free trial");
    expect(planPriceLabel(m, plan({ code: "ENTERPRISE", monthlyPriceMinor: "0", selfServe: false }), "en")).toBe("By agreement");
    expect(planPriceLabel(m, plan(), "en")).toBe("290,000 UZS / month");
  });

  it("chooses the action per plan and subscription status", () => {
    expect(planActionFor(plan({ code: "TRIAL", selfServe: false, current: true }), "TRIAL")).toBe("none");
    expect(planActionFor(plan(), "TRIAL")).toBe("choose");
    expect(planActionFor(plan({ current: true }), "ACTIVE")).toBe("renew");
    expect(planActionFor(plan({ current: true }), "EXPIRED")).toBe("choose");
    expect(planActionFor(plan(), null)).toBe("choose");
    expect(planActionFor(plan({ code: "ENTERPRISE", selfServe: false }), "ACTIVE")).toBe("contact");
  });
});

describe("addOnActions", () => {
  it("offers a request for an available add-on and the test activation only when the stub is on", () => {
    expect(addOnActions(addOn("AVAILABLE"), true)).toEqual({ request: true, activate: true, deactivate: false });
    expect(addOnActions(addOn("AVAILABLE"), false)).toEqual({ request: true, activate: false, deactivate: false });
  });

  it("does not offer a second request while one is open, but allows the test activation", () => {
    expect(addOnActions(addOn("REQUESTED"), true)).toEqual({ request: false, activate: true, deactivate: false });
    expect(addOnActions(addOn("REQUESTED"), false)).toEqual({ request: false, activate: false, deactivate: false });
  });

  it("offers turning off an active add-on and nothing for an included one", () => {
    expect(addOnActions(addOn("ACTIVE"), true)).toEqual({ request: false, activate: false, deactivate: true });
    expect(addOnActions(addOn("INCLUDED"), true)).toEqual({ request: false, activate: false, deactivate: false });
  });
});

describe("labels", () => {
  it("translates add-on states and features and falls back to the raw feature name", () => {
    expect(addOnStateLabel(m, "REQUESTED")).toBe("Request sent");
    expect(featureLabel(m, "gps")).toBe("GPS tracking");
    expect(featureLabel(m, "unknownFeature")).toBe("unknownFeature");
  });
});

describe("errorText", () => {
  it("maps an API error code to its message", () => {
    expect(errorText(m, { error: { code: "ALREADY_REQUESTED" } })).toBe(m["apiError.ALREADY_REQUESTED"]);
    expect(errorText(billingMessages.uz, { error: { code: "STUB_NOT_ALLOWED", extra: 1 } })).toBe(
      billingMessages.uz["apiError.STUB_NOT_ALLOWED"],
    );
  });

  it("falls back to the generic error for unknown codes and malformed bodies", () => {
    for (const body of [{ error: { code: "WHO_KNOWS" } }, { error: {} }, { error: "x" }, {}, null, "text", 42]) {
      expect(errorText(m, body)).toBe(m.error);
    }
  });
});