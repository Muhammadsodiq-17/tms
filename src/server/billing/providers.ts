import type { Currency } from "@prisma/client";

/**
 * Card payments go through the provider's own hosted page, so no card number, expiry or CVC ever
 * reaches this app: there are no card fields anywhere in these types, and nothing card-related is stored.
 */
export interface CheckoutRequest {
  /** Unique per attempt. */
  reference: string;
  companyId: string;
  description: string;
  amountMinor: bigint;
  currency: Currency;
}

export type CheckoutResult =
  | {
      ok: true;
      providerReference: string;
      /** PAID: money is taken, activate now. PENDING: wait for the provider, send the customer to checkoutUrl. */
      status: "PAID" | "PENDING";
      checkoutUrl: string | null;
    }
  | { ok: false; reason: string };

export type PaymentProviderKind = "stub" | "live";

export interface CardPaymentProvider {
  readonly name: PaymentProviderKind;
  createCheckout(request: CheckoutRequest): Promise<CheckoutResult>;
}

/** Development stand-in: every valid checkout is paid at once. Never makes a network call. */
export function createStubCardProvider(): CardPaymentProvider {
  return {
    name: "stub",
    async createCheckout(request) {
      if (request.amountMinor <= 0n) return { ok: false, reason: "INVALID_AMOUNT" };
      if (request.reference.trim() === "") return { ok: false, reason: "INVALID_REFERENCE" };
      return { ok: true, providerReference: `stub_${request.reference}`, status: "PAID", checkoutUrl: null };
    },
  };
}

/**
 * The live provider is not written: it needs the provider's documentation.
 * Until then it refuses every checkout, so nothing is charged and nothing is activated.
 */
export function createLiveCardProvider(): CardPaymentProvider {
  return {
    name: "live",
    async createCheckout() {
      return { ok: false, reason: "LIVE_PAYMENT_PROVIDER_NOT_CONFIGURED" };
    },
  };
}

/** Reads the PAYMENT_PROVIDER env value. Missing means stub; anything else than stub or live is a configuration error. */
export function parsePaymentProviderKind(value: string | undefined): PaymentProviderKind {
  if (value === undefined || value === "" || value === "stub") return "stub";
  if (value === "live") return "live";
  throw new Error('PAYMENT_PROVIDER must be "stub" or "live"');
}

export function createCardProvider(kind: PaymentProviderKind): CardPaymentProvider {
  return kind === "live" ? createLiveCardProvider() : createStubCardProvider();
}