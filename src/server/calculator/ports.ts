import type { Currency } from "@prisma/client";
import type { GuardDeps } from "@/server/auth/guards";
import type { ListQuery, Page } from "@/server/domain/ports";
import type { EntitlementRepo } from "@/server/plans/ports";
import type { RoutingProvider } from "@/server/routing/provider";

/** What a rate card prices a trip with. All amounts are minor units of the card's single currency. */
export interface RateCardInput {
  name: string;
  clientId: string | null;
  cargoCategoryId: string | null;
  vehicleKindId: string | null;
  originCountry: string;
  originCity: string | null;
  destinationCountry: string;
  destinationCity: string | null;
  currency: Currency;
  basePriceMinor: bigint;
  pricePerKmMinor: bigint;
  pricePerKgMinor: bigint;
  minPriceMinor: bigint;
  validFrom: Date | null;
  validTo: Date | null;
  isActive: boolean;
}

export interface RateCardRecord extends RateCardInput {
  id: string;
  clientName: string | null;
  createdAt: Date;
}

/** The currency never changes after creation. */
export type RateCardPatch = Partial<Omit<RateCardInput, "currency">>;

export type RateRefName = "client" | "cargoCategory" | "vehicleKind";

// Every method takes companyId first and only ever touches that company's rows.
export interface RateCardRepo {
  list(companyId: string, query: ListQuery): Promise<Page<RateCardRecord>>;
  find(companyId: string, id: string): Promise<RateCardRecord | null>;
  /** Every active card of the company. The service decides which ones apply and which one wins. */
  listActive(companyId: string): Promise<RateCardRecord[]>;
  /** Which of the given references do not exist inside this company. */
  missingRefs(
    companyId: string,
    refs: { clientId: string | null; cargoCategoryId: string | null; vehicleKindId: string | null },
  ): Promise<RateRefName[]>;
  create(companyId: string, input: RateCardInput): Promise<RateCardRecord>;
  update(companyId: string, id: string, patch: RateCardPatch): Promise<RateCardRecord | null>;
  delete(companyId: string, id: string): Promise<boolean>;
}

export interface CalculatorDeps extends GuardDeps {
  readonly appUrl: string;
  readonly now: () => Date;
  readonly entitlements?: EntitlementRepo;
  readonly rateCards: RateCardRepo;
  /** The one distance interface of the project; the stub never makes an outbound request. */
  readonly routing: RoutingProvider;
}