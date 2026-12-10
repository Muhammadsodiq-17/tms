import type { AddOnCode, Currency, LeadKind, LeadStatus } from "@prisma/client";
import { ApiError } from "@/server/http";
import { FEATURE_PLAN_FLAG } from "./entitlements";
import type { EntitlementDeps, Feature } from "./ports";

export const ADDON_FEATURE: Record<AddOnCode, Feature> = {
  GPS: "gps",
  ROUTING: "routing",
  ANALYTICS: "analytics",
  INVENTORY: "inventory",
  API_ACCESS: "apiAccess",
};

export interface AddOnCatalogEntry {
  code: AddOnCode;
  name: string;
  monthlyPriceMinor: bigint;
  currency: Currency;
}

export interface LeadInput {
  contactName: string;
  contactPhone: string;
  note: string | null;
}

export interface NewLead extends LeadInput {
  kind: LeadKind;
  addOnCode: AddOnCode | null;
  requestedById: string;
}

export interface LeadRecord {
  id: string;
  kind: LeadKind;
  addOnCode: AddOnCode | null;
  status: LeadStatus;
  contactName: string;
  contactPhone: string;
  note: string | null;
  createdAt: Date;
}

export type ActivateResult = "activated" | "already_active" | "no_subscription";
export type DeactivateResult = "deactivated" | "not_active" | "no_subscription";

export interface AddOnRepo {
  /** Active catalogue entries, ordered. Prices come from the database (seeded from src/lib/catalog.ts). */
  listCatalog(): Promise<AddOnCatalogEntry[]>;
  /** Codes with an open lead (NEW or CONTACTED) for this company. */
  openLeadCodes(companyId: string): Promise<AddOnCode[]>;
  createLead(companyId: string, lead: NewLead): Promise<LeadRecord>;
  /**
   * One transaction, scoped by companyId: if an add-on row is active, answer "already_active";
   * otherwise upsert it with activatedAt = now and expiresAt = null, and close the open leads for this code.
   */
  activate(companyId: string, code: AddOnCode, now: Date): Promise<ActivateResult>;
  /** Sets expiresAt = now on an active row. The row stays for history. */
  deactivate(companyId: string, code: AddOnCode, now: Date): Promise<DeactivateResult>;
}

export interface AddOnDeps extends EntitlementDeps {
  readonly addOns: AddOnRepo;
  /** True only when NODE_ENV is "development". Set in the composition root, never from a request. */
  readonly allowStubActivation: boolean;
}

export type AddOnState = "INCLUDED" | "ACTIVE" | "REQUESTED" | "AVAILABLE";

export interface AddOnView extends AddOnCatalogEntry {
  state: AddOnState;
  /** For an ACTIVE add-on: when it ends, or null when it has no end date. */
  activeUntil: Date | null;
}

/** The catalogue with this company's state for each add-on. Works for expired companies too. */
export async function listAddOns(deps: AddOnDeps, companyId: string): Promise<AddOnView[]> {
  const [catalog, record, openCodes] = await Promise.all([
    deps.addOns.listCatalog(),
    deps.entitlements.read(companyId),
    deps.addOns.openLeadCodes(companyId),
  ]);
  const now = deps.now();
  const requested = new Set<AddOnCode>(openCodes);

  return catalog.map((entry) => {
    const included = record?.plan[FEATURE_PLAN_FLAG[ADDON_FEATURE[entry.code]]] === true;
    const row = record?.addOns.find((addOn) => addOn.code === entry.code);
    const active = row !== undefined && (row.expiresAt === null || row.expiresAt.getTime() > now.getTime());

    let state: AddOnState = "AVAILABLE";
    if (included) state = "INCLUDED";
    else if (active) state = "ACTIVE";
    else if (requested.has(entry.code)) state = "REQUESTED";

    return { ...entry, state, activeUntil: state === "ACTIVE" && row !== undefined ? row.expiresAt : null };
  });
}

async function viewOf(deps: AddOnDeps, companyId: string, code: AddOnCode): Promise<AddOnView> {
  const view = (await listAddOns(deps, companyId)).find((entry) => entry.code === code);
  if (view === undefined) throw new ApiError(404, "ADDON_NOT_FOUND");
  return view;
}

/** Creates a lead for a manual sale. It never grants access. Allowed for expired companies. */
export async function requestAddOn(
  deps: AddOnDeps,
  companyId: string,
  requestedById: string,
  code: AddOnCode,
  contact: LeadInput,
): Promise<LeadRecord> {
  const view = await viewOf(deps, companyId, code);
  if (view.state === "INCLUDED") throw new ApiError(409, "INCLUDED_IN_PLAN", { addOn: code });
  if (view.state === "ACTIVE") throw new ApiError(409, "ALREADY_ACTIVE", { addOn: code });
  if (view.state === "REQUESTED") throw new ApiError(409, "ALREADY_REQUESTED", { addOn: code });
  return deps.addOns.createLead(companyId, {
    kind: "ADDON",
    addOnCode: code,
    requestedById,
    contactName: contact.contactName,
    contactPhone: contact.contactPhone,
    note: contact.note,
  });
}

/** "Contact us" for the enterprise plan. A lead only. */
export async function requestEnterpriseContact(
  deps: AddOnDeps,
  companyId: string,
  requestedById: string,
  contact: LeadInput,
): Promise<LeadRecord> {
  return deps.addOns.createLead(companyId, {
    kind: "ENTERPRISE",
    addOnCode: null,
    requestedById,
    contactName: contact.contactName,
    contactPhone: contact.contactPhone,
    note: contact.note,
  });
}

/**
 * source "stub" is the development shortcut and is refused unless deps.allowStubActivation is true.
 * source "manual" is for trusted server code after a completed manual sale (no route calls it yet).
 */
export async function activateAddOn(
  deps: AddOnDeps,
  companyId: string,
  code: AddOnCode,
  source: "stub" | "manual",
): Promise<void> {
  if (source === "stub" && !deps.allowStubActivation) throw new ApiError(403, "STUB_NOT_ALLOWED");
  const view = await viewOf(deps, companyId, code);
  if (view.state === "INCLUDED") throw new ApiError(409, "INCLUDED_IN_PLAN", { addOn: code });

  const result = await deps.addOns.activate(companyId, code, deps.now());
  if (result === "no_subscription") throw new ApiError(402, "NO_SUBSCRIPTION", { upgrade: true });
  if (result === "already_active") throw new ApiError(409, "ALREADY_ACTIVE", { addOn: code });
}

export async function deactivateAddOn(deps: AddOnDeps, companyId: string, code: AddOnCode): Promise<void> {
  await viewOf(deps, companyId, code);
  const result = await deps.addOns.deactivate(companyId, code, deps.now());
  if (result === "no_subscription") throw new ApiError(402, "NO_SUBSCRIPTION", { upgrade: true });
  if (result === "not_active") throw new ApiError(409, "NOT_ACTIVE", { addOn: code });
}
