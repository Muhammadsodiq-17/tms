import type { Currency } from "@prisma/client";
import { divRoundHalfAwayFromZero } from "@/lib/money";
import { notFound } from "@/server/domain/http";
import type { ListQuery } from "@/server/domain/ports";
import { ApiError } from "@/server/http";
import type {
  CalculatorDeps,
  RateCardInput,
  RateCardPatch,
  RateCardRecord,
  RateRefName,
} from "./ports";
import { kmToMeters, type CreateRateCardFields, type EstimateFields, type UpdateRateCardFields } from "./schema";

type CardDeps = Pick<CalculatorDeps, "rateCards">;
type EstimateDeps = Pick<CalculatorDeps, "rateCards" | "routing" | "now">;

// ───── Card selection ─────

/**
 * How much a card narrows the request. Each level outweighs everything below it,
 * so a client card always beats a card without a client, and so on down the list:
 * client > cargo category > vehicle kind > route cities > validity window.
 */
export const SPECIFICITY = {
  client: 32,
  cargoCategory: 16,
  vehicleKind: 8,
  originCity: 2,
  destinationCity: 2,
  window: 1,
} as const;

export interface CardCriteria {
  /** 00:00 UTC of the day the price is for. */
  day: Date;
  clientId: string | null;
  cargoCategoryId: string | null;
  vehicleKindId: string | null;
  originCountry: string;
  originCity: string | null;
  destinationCountry: string;
  destinationCity: string | null;
  /** When set, only cards in this currency compete. */
  currency: Currency | null;
}

const sameCity = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

/** A card with no value in a field applies to every request; a card with a value applies only to a request that has the same one. */
export function isEligible(card: RateCardRecord, criteria: CardCriteria): boolean {
  if (!card.isActive) return false;
  if (criteria.currency !== null && card.currency !== criteria.currency) return false;
  if (card.originCountry !== criteria.originCountry || card.destinationCountry !== criteria.destinationCountry) return false;
  if (card.clientId !== null && card.clientId !== criteria.clientId) return false;
  if (card.cargoCategoryId !== null && card.cargoCategoryId !== criteria.cargoCategoryId) return false;
  if (card.vehicleKindId !== null && card.vehicleKindId !== criteria.vehicleKindId) return false;
  if (card.originCity !== null && (criteria.originCity === null || !sameCity(card.originCity, criteria.originCity))) return false;
  if (card.destinationCity !== null && (criteria.destinationCity === null || !sameCity(card.destinationCity, criteria.destinationCity))) {
    return false;
  }
  // The window is inclusive on both days.
  if (card.validFrom !== null && card.validFrom.getTime() > criteria.day.getTime()) return false;
  if (card.validTo !== null && card.validTo.getTime() < criteria.day.getTime()) return false;
  return true;
}

export function specificityOf(card: RateCardRecord): number {
  let score = 0;
  if (card.clientId !== null) score += SPECIFICITY.client;
  if (card.cargoCategoryId !== null) score += SPECIFICITY.cargoCategory;
  if (card.vehicleKindId !== null) score += SPECIFICITY.vehicleKind;
  if (card.originCity !== null) score += SPECIFICITY.originCity;
  if (card.destinationCity !== null) score += SPECIFICITY.destinationCity;
  if (card.validFrom !== null || card.validTo !== null) score += SPECIFICITY.window;
  return score;
}

/**
 * The most specific eligible card wins.
 * Tie rule: with equal specificity the newest card wins (createdAt, then id), so creating a new card
 * replaces an older equivalent one.
 */
export function selectRateCard(
  cards: readonly RateCardRecord[],
  criteria: CardCriteria,
): { card: RateCardRecord; eligible: number } | null {
  const eligible = cards.filter((card) => isEligible(card, criteria));
  const ranked = [...eligible].sort(
    (a, b) =>
      specificityOf(b) - specificityOf(a) || b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id),
  );
  const card = ranked[0];
  return card === undefined ? null : { card, eligible: eligible.length };
}

// ───── Pricing ─────

export interface PriceBreakdown {
  currency: Currency;
  baseMinor: bigint;
  distanceMinor: bigint;
  weightMinor: bigint;
  /** base + distance part + weight part, before the minimum. */
  subtotalMinor: bigint;
  minPriceMinor: bigint;
  /** True when the subtotal was below the minimum price and the minimum was charged instead. */
  minimumApplied: boolean;
  totalMinor: bigint;
}

type PricingTerms = Pick<
  RateCardRecord,
  "currency" | "basePriceMinor" | "pricePerKmMinor" | "pricePerKgMinor" | "minPriceMinor"
>;

/**
 * max(minPrice, base + perKm x km + perKg x kg), in the card's own currency.
 * The distance part multiplies first and divides once (metres / 1000), rounding half away from zero.
 */
export function priceTrip(card: PricingTerms, distanceMeters: number, weightKg: number): PriceBreakdown {
  if (!Number.isSafeInteger(distanceMeters) || distanceMeters < 0) throw new RangeError("distanceMeters must be a whole number >= 0");
  if (!Number.isSafeInteger(weightKg) || weightKg < 0) throw new RangeError("weightKg must be a whole number >= 0");
  const baseMinor = card.basePriceMinor;
  const distanceMinor = divRoundHalfAwayFromZero(card.pricePerKmMinor * BigInt(distanceMeters), 1000n);
  const weightMinor = card.pricePerKgMinor * BigInt(weightKg);
  const subtotalMinor = baseMinor + distanceMinor + weightMinor;
  const minimumApplied = subtotalMinor < card.minPriceMinor;
  return {
    currency: card.currency,
    baseMinor,
    distanceMinor,
    weightMinor,
    subtotalMinor,
    minPriceMinor: card.minPriceMinor,
    minimumApplied,
    totalMinor: minimumApplied ? card.minPriceMinor : subtotalMinor,
  };
}

// ───── Estimate ─────

export interface Estimate {
  breakdown: PriceBreakdown;
  card: RateCardRecord;
  /** How many cards matched; the winner is `card`. */
  eligibleCards: number;
  distanceMeters: number;
  distanceSource: "ROUTING" | "MANUAL";
  /** Name of the routing provider that measured the distance; null for a manual distance. */
  routingProvider: string | null;
  weightKg: number;
  /** The day the price is for, YYYY-MM-DD. */
  priceDate: string;
}

const startOfUtcDay = (date: Date): Date =>
  new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));

async function assertRefs(
  deps: CardDeps,
  companyId: string,
  refs: { clientId: string | null; cargoCategoryId: string | null; vehicleKindId: string | null },
): Promise<void> {
  if (refs.clientId === null && refs.cargoCategoryId === null && refs.vehicleKindId === null) return;
  const missing: RateRefName[] = await deps.rateCards.missingRefs(companyId, refs);
  const first = missing[0];
  if (first === "client") throw new ApiError(400, "CLIENT_NOT_FOUND");
  if (first === "cargoCategory") throw new ApiError(400, "CARGO_CATEGORY_NOT_FOUND");
  if (first === "vehicleKind") throw new ApiError(400, "VEHICLE_KIND_NOT_FOUND");
}

async function resolveDistance(
  deps: Pick<CalculatorDeps, "routing">,
  fields: EstimateFields,
): Promise<{ meters: number; source: "ROUTING" | "MANUAL"; provider: string | null }> {
  if (fields.distanceKm !== undefined) {
    return { meters: kmToMeters(fields.distanceKm), source: "MANUAL", provider: null };
  }
  const { origin, destination } = fields;
  // The schema guarantees both points when there is no manual distance.
  if (origin === undefined || destination === undefined) throw new ApiError(400, "VALIDATION_FAILED");
  let meters: number;
  try {
    meters = await deps.routing.distanceMeters(origin, destination);
  } catch {
    throw new ApiError(502, "ROUTING_UNAVAILABLE");
  }
  if (!Number.isSafeInteger(meters) || meters < 0) throw new ApiError(502, "ROUTING_UNAVAILABLE");
  return { meters, source: "ROUTING", provider: deps.routing.name };
}

/** Read-only: it computes a price and stores nothing. */
export async function estimatePrice(deps: EstimateDeps, companyId: string, fields: EstimateFields): Promise<Estimate> {
  const clientId = fields.clientId ?? null;
  const cargoCategoryId = fields.cargoCategoryId ?? null;
  const vehicleKindId = fields.vehicleKindId ?? null;
  await assertRefs(deps, companyId, { clientId, cargoCategoryId, vehicleKindId });

  const day = fields.date === undefined ? startOfUtcDay(deps.now()) : new Date(`${fields.date}T00:00:00.000Z`);
  const criteria: CardCriteria = {
    day,
    clientId,
    cargoCategoryId,
    vehicleKindId,
    originCountry: fields.originCountry ?? "UZ",
    originCity: fields.originCity ?? null,
    destinationCountry: fields.destinationCountry ?? "UZ",
    destinationCity: fields.destinationCity ?? null,
    currency: fields.currency ?? null,
  };
  const selected = selectRateCard(await deps.rateCards.listActive(companyId), criteria);
  if (selected === null) throw new ApiError(404, "NO_RATE_CARD");

  const distance = await resolveDistance(deps, fields);
  return {
    breakdown: priceTrip(selected.card, distance.meters, fields.weightKg),
    card: selected.card,
    eligibleCards: selected.eligible,
    distanceMeters: distance.meters,
    distanceSource: distance.source,
    routingProvider: distance.provider,
    weightKg: fields.weightKg,
    priceDate: day.toISOString().slice(0, 10),
  };
}

// ───── Rate card management ─────

function assertPriced(terms: Pick<RateCardInput, "basePriceMinor" | "pricePerKmMinor" | "pricePerKgMinor" | "minPriceMinor">): void {
  if (
    terms.basePriceMinor <= 0n &&
    terms.pricePerKmMinor <= 0n &&
    terms.pricePerKgMinor <= 0n &&
    terms.minPriceMinor <= 0n
  ) {
    throw new ApiError(400, "EMPTY_PRICING");
  }
}

function assertWindow(validFrom: Date | null, validTo: Date | null): void {
  if (validFrom !== null && validTo !== null && validTo.getTime() < validFrom.getTime()) {
    throw new ApiError(400, "INVALID_RANGE");
  }
}

export function listRateCards(deps: CardDeps, companyId: string, query: ListQuery) {
  return deps.rateCards.list(companyId, query);
}

export async function getRateCard(deps: CardDeps, companyId: string, id: string): Promise<RateCardRecord> {
  const card = await deps.rateCards.find(companyId, id);
  if (card === null) throw notFound();
  return card;
}

export async function createRateCard(deps: CardDeps, companyId: string, fields: CreateRateCardFields): Promise<RateCardRecord> {
  const input: RateCardInput = {
    name: fields.name,
    clientId: fields.clientId ?? null,
    cargoCategoryId: fields.cargoCategoryId ?? null,
    vehicleKindId: fields.vehicleKindId ?? null,
    originCountry: fields.originCountry ?? "UZ",
    originCity: fields.originCity ?? null,
    destinationCountry: fields.destinationCountry ?? "UZ",
    destinationCity: fields.destinationCity ?? null,
    currency: fields.currency,
    basePriceMinor: fields.basePriceMinor ?? 0n,
    pricePerKmMinor: fields.pricePerKmMinor ?? 0n,
    pricePerKgMinor: fields.pricePerKgMinor ?? 0n,
    minPriceMinor: fields.minPriceMinor ?? 0n,
    validFrom: fields.validFrom ?? null,
    validTo: fields.validTo ?? null,
    isActive: fields.isActive ?? true,
  };
  assertPriced(input);
  assertWindow(input.validFrom, input.validTo);
  await assertRefs(deps, companyId, input);
  return deps.rateCards.create(companyId, input);
}

export async function updateRateCard(
  deps: CardDeps,
  companyId: string,
  id: string,
  fields: UpdateRateCardFields,
): Promise<RateCardRecord> {
  const existing = await getRateCard(deps, companyId, id);

  const patch: RateCardPatch = {};
  if (fields.name !== undefined) patch.name = fields.name;
  if (fields.clientId !== undefined) patch.clientId = fields.clientId;
  if (fields.cargoCategoryId !== undefined) patch.cargoCategoryId = fields.cargoCategoryId;
  if (fields.vehicleKindId !== undefined) patch.vehicleKindId = fields.vehicleKindId;
  if (fields.originCountry !== undefined) patch.originCountry = fields.originCountry;
  if (fields.originCity !== undefined) patch.originCity = fields.originCity;
  if (fields.destinationCountry !== undefined) patch.destinationCountry = fields.destinationCountry;
  if (fields.destinationCity !== undefined) patch.destinationCity = fields.destinationCity;
  if (fields.basePriceMinor !== undefined) patch.basePriceMinor = fields.basePriceMinor;
  if (fields.pricePerKmMinor !== undefined) patch.pricePerKmMinor = fields.pricePerKmMinor;
  if (fields.pricePerKgMinor !== undefined) patch.pricePerKgMinor = fields.pricePerKgMinor;
  if (fields.minPriceMinor !== undefined) patch.minPriceMinor = fields.minPriceMinor;
  if (fields.validFrom !== undefined) patch.validFrom = fields.validFrom;
  if (fields.validTo !== undefined) patch.validTo = fields.validTo;
  if (fields.isActive !== undefined) patch.isActive = fields.isActive;

  // The rules apply to the card as it will be after the patch, not to the patch alone.
  assertPriced({
    basePriceMinor: patch.basePriceMinor ?? existing.basePriceMinor,
    pricePerKmMinor: patch.pricePerKmMinor ?? existing.pricePerKmMinor,
    pricePerKgMinor: patch.pricePerKgMinor ?? existing.pricePerKgMinor,
    minPriceMinor: patch.minPriceMinor ?? existing.minPriceMinor,
  });
  assertWindow(
    patch.validFrom === undefined ? existing.validFrom : patch.validFrom,
    patch.validTo === undefined ? existing.validTo : patch.validTo,
  );
  await assertRefs(deps, companyId, {
    clientId: patch.clientId ?? null,
    cargoCategoryId: patch.cargoCategoryId ?? null,
    vehicleKindId: patch.vehicleKindId ?? null,
  });

  const updated = await deps.rateCards.update(companyId, id, patch);
  if (updated === null) throw notFound();
  return updated;
}

export async function deleteRateCard(deps: CardDeps, companyId: string, id: string): Promise<void> {
  if (!(await deps.rateCards.delete(companyId, id))) throw notFound();
}