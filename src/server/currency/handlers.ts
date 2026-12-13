import { recordAudit } from "@/server/audit/log";
import { z } from "zod";
import { CURRENCIES, formatRate, isCurrencyCode, minorToJson } from "@/lib/money";
import { requirePermission } from "@/server/auth/guards";
import { ApiError, assertSameOrigin, handle, jsonResponse, readJson, zEnum } from "@/server/http";
import type { CurrencyDeps, HistoryQuery, HistoryRecord, RateRecord } from "./ports";
import { listHistory, listRates, setRate } from "./rates";
import { requireWritable } from "@/server/plans/writable";

const rateBody = z.object({
  currency: zEnum(CURRENCIES),
  rate: z.string().trim().min(1).max(40),
  reason: z.string().trim().max(200).optional(),
});

const rateJson = (rate: RateRecord) => ({
  currency: rate.currency,
  rateScaled: minorToJson(rate.rateScaled),
  rate: formatRate(rate.rateScaled),
  updatedAt: rate.updatedAt.toISOString(),
  updatedByName: rate.updatedByName,
});

const historyJson = (row: HistoryRecord) => ({
  id: row.id,
  currency: row.currency,
  oldRateScaled: row.oldRateScaled === null ? null : minorToJson(row.oldRateScaled),
  oldRate: row.oldRateScaled === null ? null : formatRate(row.oldRateScaled),
  newRateScaled: minorToJson(row.newRateScaled),
  newRate: formatRate(row.newRateScaled),
  reason: row.reason,
  changedById: row.changedById,
  changedByName: row.changedByName,
  changedAt: row.changedAt.toISOString(),
});

function parseHistoryQuery(request: Request): HistoryQuery {
  const params = new URL(request.url).searchParams;
  const rawLimit = params.get("limit");
  const limit = rawLimit === null ? 20 : Number(rawLimit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new ApiError(400, "INVALID_QUERY");

  const rawCurrency = params.get("currency");
  if (rawCurrency !== null && !isCurrencyCode(rawCurrency)) throw new ApiError(400, "INVALID_QUERY");

  const rawBefore = params.get("before");
  let before: Date | null = null;
  if (rawBefore !== null) {
    before = new Date(rawBefore);
    if (Number.isNaN(before.getTime())) throw new ApiError(400, "INVALID_QUERY");
  }
  return { currency: rawCurrency, limit, before };
}

/** FINANCE view. The company comes from the session only. */
export function handleListRates(request: Request, deps: CurrencyDeps): Promise<Response> {
  return handle(async () => {
    const ctx = await requirePermission("FINANCE", "VIEW")(request, deps);
    const overview = await listRates(deps, ctx.companyId);
    return jsonResponse({
      baseCurrency: overview.baseCurrency,
      rates: overview.rates.map((entry) =>
        entry.rate === null
          ? { currency: entry.currency, rateScaled: null, rate: null, updatedAt: null, updatedByName: null }
          : rateJson(entry.rate),
      ),
    });
  });
}

/** FINANCE edit (the OWNER always passes). Used for both PUT and POST. */
export function handleSetRate(request: Request, deps: CurrencyDeps): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const ctx = await requirePermission("FINANCE", "EDIT")(request, deps);
    await requireWritable(request, deps, ctx);
    const body = await readJson(request, rateBody);
    const result = await setRate(
      deps,
      { companyId: ctx.companyId, userId: ctx.userId },
      { currency: body.currency, rate: body.rate, reason: body.reason === undefined || body.reason === "" ? null : body.reason },
    );
    if (result.changed) await recordAudit(request, deps, { companyId: ctx.companyId, actorId: ctx.userId, actorRole: ctx.role, action: "currency.rate.update", entityType: "ExchangeRate", entityId: null, after: { currency: body.currency, rate: String(body.rate), reason: body.reason ?? null } });
    return jsonResponse({ changed: result.changed, rate: rateJson(result.rate) });
  });
}

export function handleRateHistory(request: Request, deps: CurrencyDeps): Promise<Response> {
  return handle(async () => {
    const ctx = await requirePermission("FINANCE", "VIEW")(request, deps);
    const items = await listHistory(deps, ctx.companyId, parseHistoryQuery(request));
    return jsonResponse({ items: items.map(historyJson) });
  });
}