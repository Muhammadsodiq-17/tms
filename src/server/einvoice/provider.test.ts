import { describe, expect, it } from "vitest";
import { createEInvoiceProvider, createStubEInvoiceProvider, stubExternalId, type EInvoiceSubmission } from "./provider";

function submission(overrides: Partial<EInvoiceSubmission> = {}): EInvoiceSubmission {
  return {
    companyId: "company_a", invoiceId: "inv_1", number: "INV-2026-0001", issueDate: new Date(Date.UTC(2026, 10, 25)), currency: "UZS",
    subtotalMinor: 1_000_000n, taxMinor: 120_000n, totalMinor: 1_120_000n,
    seller: { name: "Namuna Yuk", tin: "123456789" }, buyer: { name: "Mijoz", tin: null },
    items: [{ description: "Yuk tashish", quantity: 1, unitPriceMinor: 1_000_000n, totalMinor: 1_000_000n }],
    ...overrides,
  };
}

describe("stub e-invoice provider", () => {
  it("accepts a consistent invoice as PENDING and keeps it", async () => {
    const provider = createStubEInvoiceProvider();
    const result = await provider.submit(submission());
    expect(result).toEqual({ ok: true, externalId: stubExternalId("company_a", "inv_1"), status: "PENDING" });
    expect(provider.submissions()).toHaveLength(1);
    expect(provider.name).toBe("stub");
  });

  it("is idempotent for the same company and invoice", async () => {
    const provider = createStubEInvoiceProvider();
    const first = await provider.submit(submission());
    const second = await provider.submit(submission({ number: "INV-CHANGED" }));
    expect(second).toEqual(first);
    expect(provider.submissions()).toHaveLength(1);
    expect(provider.submissions()[0]?.number).toBe("INV-2026-0001");
  });

  it("gives different companies different ids even for the same invoice id", () => {
    expect(stubExternalId("company_a", "inv_1")).not.toBe(stubExternalId("company_b", "inv_1"));
    expect(stubExternalId("company_a", "inv_1")).toBe(stubExternalId("company_a", "inv_1"));
    expect(stubExternalId("company_a", "inv_1")).not.toContain("company_a");
  });

  it("refuses empty, non-positive and inconsistent invoices without storing them", async () => {
    const provider = createStubEInvoiceProvider();
    for (const bad of [
      submission({ items: [] }),
      submission({ totalMinor: 0n, subtotalMinor: 0n, taxMinor: 0n, items: [{ description: "x", quantity: 1, unitPriceMinor: 0n, totalMinor: 0n }] }),
      submission({ subtotalMinor: 999_999n }),
      submission({ taxMinor: 1n }),
    ]) {
      expect(await provider.submit(bad)).toEqual({ ok: false, code: "INVALID_INPUT" });
    }
    expect(provider.submissions()).toHaveLength(0);
  });

  it("fails exactly one call after failNext and then recovers", async () => {
    const provider = createStubEInvoiceProvider();
    provider.failNext("UNAVAILABLE");
    expect(await provider.submit(submission())).toEqual({ ok: false, code: "UNAVAILABLE" });
    expect(provider.submissions()).toHaveLength(0);
    expect((await provider.submit(submission())).ok).toBe(true);
    provider.failNext("REJECTED");
    expect(await provider.submit(submission({ invoiceId: "inv_2" }))).toEqual({ ok: false, code: "REJECTED" });
  });

  it("reports status, follows settle() and says NOT_FOUND for unknown ids", async () => {
    const provider = createStubEInvoiceProvider();
    const sent = await provider.submit(submission());
    if (!sent.ok) throw new Error("submit failed");
    expect(await provider.status(sent.externalId)).toEqual({ ok: true, status: "PENDING" });
    expect(provider.settle(sent.externalId, "ACCEPTED")).toBe(true);
    expect(await provider.status(sent.externalId)).toEqual({ ok: true, status: "ACCEPTED" });
    expect(await provider.submit(submission())).toMatchObject({ ok: true, status: "ACCEPTED" });
    expect(await provider.status("stub-unknown")).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(provider.settle("stub-unknown", "REJECTED")).toBe(false);
    provider.failNext("UNAVAILABLE");
    expect(await provider.status(sent.externalId)).toEqual({ ok: false, code: "UNAVAILABLE" });
  });

  it("never makes a network call", async () => {
    const original = globalThis.fetch;
    globalThis.fetch = (() => {
      throw new Error("network call attempted");
    }) as typeof fetch;
    try {
      const provider = createStubEInvoiceProvider();
      const sent = await provider.submit(submission());
      if (sent.ok) await provider.status(sent.externalId);
      expect(provider.submissions()).toHaveLength(1);
    } finally {
      globalThis.fetch = original;
    }
  });
});

describe("createEInvoiceProvider", () => {
  it("defaults to the stub and accepts EINVOICE_MODE=stub", () => {
    expect(createEInvoiceProvider({}).name).toBe("stub");
    expect(createEInvoiceProvider({ EINVOICE_MODE: "" }).name).toBe("stub");
    expect(createEInvoiceProvider({ EINVOICE_MODE: "stub" }).name).toBe("stub");
  });

  it("refuses live mode until an adapter exists, and unknown modes", () => {
    expect(() => createEInvoiceProvider({ EINVOICE_MODE: "live" })).toThrow("no adapter yet");
    expect(() => createEInvoiceProvider({ EINVOICE_MODE: "sandbox" })).toThrow('Unknown EINVOICE_MODE "sandbox"');
  });
});
