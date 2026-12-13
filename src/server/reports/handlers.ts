import { recordAudit } from "@/server/audit/log";
import { reportMessages } from "@/lib/i18n/report-messages";
import type { AppLocale } from "@/lib/i18n/locales";
import { requireCompany } from "@/server/auth/guards";
import { ApiError, handle, jsonResponse } from "@/server/http";
import { loadAnalytics } from "./analytics";
import { loadDashboard } from "./dashboard";
import { buildMonthlyWorkbook } from "./export-excel";
import { buildMonthlyPdf } from "./export-pdf";
import { isPeriodKind, parseMonthParam, type Anchor, type PeriodKind } from "./period";
import type { ReportsDeps } from "./ports";
import { loadTripProfit } from "./trip-profit";

interface Access {
  companyId: string;
  userId: string;
  locale: AppLocale;
  canFinance: boolean;
}

/** REPORTS view is needed for everything; FINANCE view only widens what is returned. The company comes from the session. */
async function requireReports(request: Request, deps: ReportsDeps): Promise<Access> {
  const { user, companyId } = await requireCompany(request, deps);
  if (!(await deps.engine.can(companyId, user.role, "REPORTS", "VIEW"))) throw new ApiError(403, "FORBIDDEN");
  const canFinance = await deps.engine.can(companyId, user.role, "FINANCE", "VIEW");
  return { companyId, userId: user.id, locale: user.locale, canFinance };
}

/** Money as decimal strings and dates as ISO strings, as the rest of the API does. */
export function toJson(value: unknown): unknown {
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(toJson);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, toJson(item)]));
  }
  return value;
}

const respond = (value: unknown): Response => jsonResponse(toJson(value) as Record<string, unknown>);

function parsePeriodQuery(params: URLSearchParams): { kind: PeriodKind; anchor: Anchor | null } {
  const rawKind = params.get("period") ?? "month";
  if (!isPeriodKind(rawKind)) throw new ApiError(400, "INVALID_QUERY");
  const rawMonth = params.get("month");
  if (rawMonth === null) return { kind: rawKind, anchor: null };
  const anchor = parseMonthParam(rawMonth);
  if (anchor === null) throw new ApiError(400, "INVALID_QUERY");
  return { kind: rawKind, anchor };
}

function intParam(params: URLSearchParams, name: string, fallback: number, min: number, max: number): number {
  const raw = params.get(name);
  if (raw === null) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) throw new ApiError(400, "INVALID_QUERY");
  return value;
}

export function handleDashboard(request: Request, deps: ReportsDeps): Promise<Response> {
  return handle(async () => {
    const access = await requireReports(request, deps);
    const { kind, anchor } = parsePeriodQuery(new URL(request.url).searchParams);
    return respond(
      await loadDashboard(deps, { companyId: access.companyId, userId: access.userId, canFinance: access.canFinance, kind, anchor }),
    );
  });
}

/** Needs both REPORTS and FINANCE view. */
export function handleTripProfit(request: Request, deps: ReportsDeps): Promise<Response> {
  return handle(async () => {
    const access = await requireReports(request, deps);
    if (!access.canFinance) throw new ApiError(403, "FORBIDDEN");
    const params = new URL(request.url).searchParams;
    const { kind, anchor } = parsePeriodQuery(params);
    return respond(
      await loadTripProfit(deps, {
        companyId: access.companyId,
        userId: access.userId,
        kind,
        anchor,
        limit: intParam(params, "limit", 50, 1, 200),
        offset: intParam(params, "offset", 0, 0, 1_000_000),
      }),
    );
  });
}

/** Extended analytics are part of the ANALYTICS add-on. */
export function handleAnalytics(request: Request, deps: ReportsDeps): Promise<Response> {
  return handle(async () => {
    const access = await requireReports(request, deps);
    if (!(await deps.hasAnalytics(access.companyId))) throw new ApiError(403, "ADDON_REQUIRED", { upgrade: true });
    const { kind, anchor } = parsePeriodQuery(new URL(request.url).searchParams);
    return respond(await loadAnalytics(deps, { companyId: access.companyId, canFinance: access.canFinance, kind, anchor }));
  });
}

function download(bytes: Uint8Array, filename: string, type: string): Response {
  const body = new Uint8Array(new ArrayBuffer(bytes.byteLength));
  body.set(bytes);
  return new Response(body, {
    status: 200,
    headers: {
      "content-type": type,
      "content-disposition": `attachment; filename="${filename}"`,
      "cache-control": "private, no-store",
    },
  });
}

/** Monthly report as .xlsx or .pdf. Finance parts are left out without FINANCE view. */
export function handleExport(request: Request, deps: ReportsDeps): Promise<Response> {
  return handle(async () => {
    const access = await requireReports(request, deps);
    const params = new URL(request.url).searchParams;
    const format = params.get("format") ?? "xlsx";
    if (format !== "xlsx" && format !== "pdf") throw new ApiError(400, "INVALID_QUERY");
    const rawMonth = params.get("month");
    const anchor = rawMonth === null ? null : parseMonthParam(rawMonth);
    if (rawMonth !== null && anchor === null) throw new ApiError(400, "INVALID_QUERY");

    const dashboard = await loadDashboard(deps, {
      companyId: access.companyId,
      userId: access.userId,
      canFinance: access.canFinance,
      kind: "month",
      anchor,
    });
    const filename = `report-${dashboard.period.key}.${format}`;
    await recordAudit(request, deps, { companyId: access.companyId, actorId: access.userId, actorRole: null, action: "export.report", entityType: "Report", entityId: null, after: { format, period: dashboard.period.key } });

    if (format === "pdf") {
      // The PDF fonts have no Cyrillic: Russian users get the English labels.
      const m = reportMessages[access.locale === "ru" ? "en" : access.locale];
      return download(await buildMonthlyPdf({ dashboard, m, generatedAt: deps.now() }), filename, "application/pdf");
    }
    const trips = access.canFinance
      ? await loadTripProfit(deps, {
          companyId: access.companyId,
          userId: access.userId,
          kind: "month",
          anchor,
          limit: 200,
          offset: 0,
        })
      : null;
    const bytes = await buildMonthlyWorkbook({ dashboard, trips, m: reportMessages[access.locale] });
    return download(bytes, filename, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  });
}