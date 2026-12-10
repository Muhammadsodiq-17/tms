import { describe, expect, it } from "vitest";
import {
  createCardProvider,
  createLiveCardProvider,
  createStubCardProvider,
  parsePaymentProviderKind,
  type CheckoutRequest,
} from "./providers";

const request: CheckoutRequest = {
  reference: "company-a-BUSINESS-1",
  companyId: "company-a",
  description: "Biznes, 30 kun",
  amountMinor: 79_000_000n,
  currency: "UZS",
};

describe("stub card provider", () => {
  it("pays a valid checkout at once, with no checkout page", async () => {
    const result = await createStubCardProvider().createCheckout(request);
    expect(result).toEqual({
      ok: true,
      providerReference: "stub_company-a-BUSINESS-1",
      status: "PAID",
      checkoutUrl: null,
    });
  });

  it("returns nothing that looks like card data", async () => {
    const result = await createStubCardProvider().createCheckout(request);
    expect(Object.keys(result).sort()).toEqual(["checkoutUrl", "ok", "providerReference", "status"]);
  });

  it("refuses a zero or negative amount and an empty reference", async () => {
    const provider = createStubCardProvider();
    expect(await provider.createCheckout({ ...request, amountMinor: 0n })).toEqual({ ok: false, reason: "INVALID_AMOUNT" });
    expect(await provider.createCheckout({ ...request, amountMinor: -1n })).toEqual({ ok: false, reason: "INVALID_AMOUNT" });
    expect(await provider.createCheckout({ ...request, reference: "  " })).toEqual({
      ok: false,
      reason: "INVALID_REFERENCE",
    });
  });
});

describe("live card provider", () => {
  it("refuses every checkout until it is configured", async () => {
    expect(await createLiveCardProvider().createCheckout(request)).toEqual({
      ok: false,
      reason: "LIVE_PAYMENT_PROVIDER_NOT_CONFIGURED",
    });
  });
});

describe("provider selection", () => {
  it("defaults to the stub when the variable is missing or empty", () => {
    expect(parsePaymentProviderKind(undefined)).toBe("stub");
    expect(parsePaymentProviderKind("")).toBe("stub");
  });

  it("accepts stub and live and rejects anything else", () => {
    expect(parsePaymentProviderKind("stub")).toBe("stub");
    expect(parsePaymentProviderKind("live")).toBe("live");
    expect(() => parsePaymentProviderKind("bogus")).toThrow("PAYMENT_PROVIDER");
  });

  it("builds the provider that matches the kind", () => {
    expect(createCardProvider("stub").name).toBe("stub");
    expect(createCardProvider("live").name).toBe("live");
  });
});