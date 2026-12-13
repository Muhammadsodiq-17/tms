import { minorToJson } from "@/lib/money";
import { requirePermission, type AuthContext } from "@/server/auth/guards";
import { parseId } from "@/server/domain/http";
import { listQueryFromParams } from "@/server/domain/params";
import { assertSameOrigin, handle, jsonResponse, readJson } from "@/server/http";
import { requireWritable } from "@/server/plans/writable";
import type { CalculatorDeps, RateCardRecord } from "./ports";
import { createRateCardSchema, estimateSchema, updateRateCardSchema } from "./schema";
import {
  createRateCard,
  deleteRateCard,
  estimatePrice,
  getRateCard,
  listRateCards,
  updateRateCard,
  type Estimate,
} from "./service";

const dayOf = (date: Date | null): string | null => (date === null ? null : date.toISOString().slice(0, 10));

/** Amounts are decimal strings of minor units; the validity window is YYYY-MM-DD. */
export function rateCardJson(card: RateCardRecord) {
  return {
    id: card.id,
    name: card.name,
    clientId: card.clientId,
    clientName: card.clientName,
    cargoCategoryId: card.cargoCategoryId,
    vehicleKindId: card.vehicleKindId,
    originCountry: card.originCountry,
    originCity: card.originCity,
    destinationCountry: card.destinationCountry,
    destinationCity: card.destinationCity,
    currency: card.currency,
    basePriceMinor: minorToJson(card.basePriceMinor),
    pricePerKmMinor: minorToJson(card.pricePerKmMinor),
    pricePerKgMinor: minorToJson(card.pricePerKgMinor),
    minPriceMinor: minorToJson(card.minPriceMinor),
    validFrom: dayOf(card.validFrom),
    validTo: dayOf(card.validTo),
    isActive: card.isActive,
    createdAt: card.createdAt.toISOString(),
  };
}

export function estimateJson(estimate: Estimate) {
  const b = estimate.breakdown;
  return {
    breakdown: {
      currency: b.currency,
      baseMinor: minorToJson(b.baseMinor),
      distanceMinor: minorToJson(b.distanceMinor),
      weightMinor: minorToJson(b.weightMinor),
      subtotalMinor: minorToJson(b.subtotalMinor),
      minPriceMinor: minorToJson(b.minPriceMinor),
      minimumApplied: b.minimumApplied,
      totalMinor: minorToJson(b.totalMinor),
    },
    card: rateCardJson(estimate.card),
    eligibleCards: estimate.eligibleCards,
    distanceMeters: estimate.distanceMeters,
    distanceSource: estimate.distanceSource,
    routingProvider: estimate.routingProvider,
    weightKg: estimate.weightKg,
    priceDate: estimate.priceDate,
  };
}

function requireFinanceViewer(request: Request, deps: CalculatorDeps): Promise<AuthContext> {
  return requirePermission("FINANCE", "VIEW")(request, deps);
}

/** FINANCE permission for the action, then the expired-subscription write block. Reads are never blocked. */
async function requireFinanceEditor(
  request: Request,
  deps: CalculatorDeps,
  action: "EDIT" | "DELETE" = "EDIT",
): Promise<AuthContext> {
  const ctx = await requirePermission("FINANCE", action)(request, deps);
  await requireWritable(request, deps, ctx);
  return ctx;
}

/** A POST that only computes: FINANCE VIEW is enough and the expired-subscription block does not apply. */
export function handleEstimate(request: Request, deps: CalculatorDeps): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const ctx = await requireFinanceViewer(request, deps);
    const fields = await readJson(request, estimateSchema);
    return jsonResponse({ estimate: estimateJson(await estimatePrice(deps, ctx.companyId, fields)) });
  });
}

export function handleListRateCards(request: Request, deps: CalculatorDeps): Promise<Response> {
  return handle(async () => {
    const ctx = await requireFinanceViewer(request, deps);
    const url = new URL(request.url);
    const query = listQueryFromParams(Object.fromEntries(url.searchParams.entries()));
    const page = await listRateCards(deps, ctx.companyId, query);
    return jsonResponse({ items: page.items.map(rateCardJson), total: page.total });
  });
}

export function handleCreateRateCard(request: Request, deps: CalculatorDeps): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const ctx = await requireFinanceEditor(request, deps);
    const fields = await readJson(request, createRateCardSchema);
    return jsonResponse({ rateCard: rateCardJson(await createRateCard(deps, ctx.companyId, fields)) }, 201);
  });
}

export function handleGetRateCard(request: Request, deps: CalculatorDeps, id: string): Promise<Response> {
  return handle(async () => {
    const ctx = await requireFinanceViewer(request, deps);
    return jsonResponse({ rateCard: rateCardJson(await getRateCard(deps, ctx.companyId, parseId(id))) });
  });
}

export function handleUpdateRateCard(request: Request, deps: CalculatorDeps, id: string): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const ctx = await requireFinanceEditor(request, deps);
    const cardId = parseId(id);
    const fields = await readJson(request, updateRateCardSchema);
    return jsonResponse({ rateCard: rateCardJson(await updateRateCard(deps, ctx.companyId, cardId, fields)) });
  });
}

export function handleDeleteRateCard(request: Request, deps: CalculatorDeps, id: string): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const ctx = await requireFinanceEditor(request, deps, "DELETE");
    await deleteRateCard(deps, ctx.companyId, parseId(id));
    return jsonResponse({ ok: true });
  });
}