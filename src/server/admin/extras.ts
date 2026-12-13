import { AddOnCode, LeadStatus } from "@prisma/client";
import { z } from "zod";
import type { AuditRecord } from "@/server/audit/port";
import { requireSuperadmin } from "@/server/auth/require-superadmin";
import { ApiError, assertSameOrigin, getRequestMeta, handle, jsonResponse, readJson } from "@/server/http";
import type { AdminDeps } from "./ports";

export interface Lead {
  id: string;
  companyId: string;
  companyName: string;
  kind: string;
  addOnCode: AddOnCode | null;
  contactName: string;
  contactPhone: string;
  note: string | null;
  status: LeadStatus;
  createdAt: Date;
}

export interface ExtrasRepo {
  /** Null when the company does not exist. */
  addOns(companyId: string): Promise<AddOnCode[] | null>;
  setAddOn(companyId: string, code: AddOnCode, active: boolean, audit: AuditRecord): Promise<"OK" | "NO_SUBSCRIPTION" | "UNKNOWN_ADDON" | "NO_CHANGE">;
  leads(input: { status?: LeadStatus; skip: number; take: number }): Promise<{ items: Lead[]; total: number }>;
  /** False when there is no such lead. The repo fills companyId and before. */
  setLeadStatus(id: string, status: LeadStatus, audit: AuditRecord): Promise<boolean>;
}

export type ExtrasDeps = AdminDeps & { readonly extras: ExtrasRepo };

const leadQuery = z.object({
  status: z.enum(LeadStatus).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
});

export function getAddOns(request: Request, id: string, deps: ExtrasDeps): Promise<Response> {
  return handle(async () => {
    await requireSuperadmin(request, deps);
    const active = await deps.extras.addOns(id);
    if (active === null) throw new ApiError(404, "NOT_FOUND");
    return jsonResponse({ active });
  });
}

export function setAddOn(request: Request, id: string, deps: ExtrasDeps): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const { userId } = await requireSuperadmin(request, deps);
    const { code, active } = await readJson(request, z.object({ code: z.enum(AddOnCode), active: z.boolean() }));
    if ((await deps.extras.addOns(id)) === null) throw new ApiError(404, "NOT_FOUND");
    const result = await deps.extras.setAddOn(id, code, active, {
      companyId: id, actorId: userId, actorRole: "SUPERADMIN",
      action: active ? "ADMIN_ADDON_ENABLED" : "ADMIN_ADDON_DISABLED",
      entityType: "Company", entityId: id, after: { code, active }, ...getRequestMeta(request),
    });
    if (result !== "OK") throw new ApiError(409, result);
    return jsonResponse({ active: await deps.extras.addOns(id) });
  });
}

export function listLeads(request: Request, deps: ExtrasDeps): Promise<Response> {
  return handle(async () => {
    await requireSuperadmin(request, deps);
    const { status, page } = leadQuery.parse(Object.fromEntries(new URL(request.url).searchParams));
    return jsonResponse({ ...(await deps.extras.leads({ status, skip: (page - 1) * 20, take: 20 })), page });
  });
}

export function updateLead(request: Request, id: string, deps: ExtrasDeps): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const { userId } = await requireSuperadmin(request, deps);
    const { status } = await readJson(request, z.object({ status: z.enum(LeadStatus) }));
    const found = await deps.extras.setLeadStatus(id, status, {
      companyId: null, actorId: userId, actorRole: "SUPERADMIN", action: "ADMIN_LEAD_STATUS",
      entityType: "AddOnLead", entityId: id, after: { status }, ...getRequestMeta(request),
    });
    if (!found) throw new ApiError(404, "NOT_FOUND");
    return jsonResponse({ ok: true });
  });
}