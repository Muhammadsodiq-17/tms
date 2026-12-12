import type { PermissionArea, Role } from "@prisma/client";
import { headers } from "next/headers";
import type { SubscriptionResponse } from "@/lib/billing-view";
import { getEnv } from "@/lib/env";
import { resolveMenu, type MenuItemId, type ResolvedGroup } from "@/lib/nav/menu";
import { prisma } from "@/lib/prisma";
import { requireCompany } from "@/server/auth/guards";
import { getDeps } from "@/server/deps";
import { ApiError } from "@/server/http";
import { handleGetPreferences, type Preferences } from "@/server/me/handlers";
import type { AreaGrants } from "@/server/permissions/engine";
import { getBillingDeps } from "@/server/plans/billing-deps";
import { handleGetSubscription } from "@/server/plans/billing-handlers";
import { getEntitlementDeps, hasFeature } from "@/server/plans/deps";
import { getSubscriptionState, type BannerState } from "@/server/plans/entitlements";

/** "member": any company user. "driverOnly": the driver's own page. Otherwise VIEW on the area. */
export const MENU_RULES: Readonly<Record<MenuItemId, PermissionArea | "member" | "driverOnly">> = {
  dashboard: "REPORTS",
  driver: "driverOnly",
  orders: "ORDERS",
  clients: "CLIENTS",
  cargoBoard: "CARGO_BOARD",
  schedule: "SCHEDULE",
  drivers: "DRIVERS",
  vehicles: "VEHICLES",
  map: "VEHICLES",
  inventory: "INVENTORY",
  documents: "DOCUMENTS",
  invoices: "FINANCE",
  payments: "FINANCE",
  expenses: "FINANCE",
  payroll: "FINANCE",
  calculator: "FINANCE",
  reports: "REPORTS",
  routing: "ROUTING",
  company: "member",
  billing: "SETTINGS",
};

export function canSee(id: MenuItemId, role: Role, grants: AreaGrants): boolean {
  const rule = MENU_RULES[id];
  if (rule === "member") return true;
  if (rule === "driverOnly") return role === "DRIVER";
  return grants[rule]?.includes("VIEW") ?? false;
}

export interface ShellData {
  userName: string;
  role: Role;
  groups: ResolvedGroup[];
  banner: BannerState;
  usage: { used: number; max: number } | null;
  unread: number;
  notifications: Array<{ id: string; title: string; body: string }>;
  currency: Preferences["currencyView"] | null;
}

/** Null for anonymous, blocked or company-less users: the header then has no menu. */
export async function loadShell(): Promise<ShellData | null> {
  const cookie = (await headers()).get("cookie") ?? "";
  const request = new Request(getEnv().APP_URL, { headers: { cookie } });
  const deps = getDeps();

  const context = await requireCompany(request, deps).catch((error: unknown) => {
    if (error instanceof ApiError) return null;
    throw error;
  });
  if (context === null) return null;
  const { user, companyId } = context;

  const grants = await deps.engine.grantsFor(companyId, user.role);
  const unreadWhere = { companyId, userId: user.id, channel: "IN_APP" as const, readAt: null };

  const [groups, state, subscription, profile, unread, notifications, currency] = await Promise.all([
    resolveMenu({
      can: async (id) => canSee(id, user.role, grants),
      has: (feature) => hasFeature(companyId, feature),
    }),
    getSubscriptionState(getEntitlementDeps(), companyId),
    loadSubscription(request),
    prisma.user.findUnique({ where: { id: user.id }, select: { fullName: true } }),
    prisma.notification.count({ where: unreadWhere }),
    prisma.notification.findMany({
      where: unreadWhere,
      orderBy: { createdAt: "desc" },
      take: 5,
      select: { id: true, title: true, body: true },
    }),
    loadCurrency(request),
  ]);

  return {
    userName: profile?.fullName ?? "",
    role: user.role,
    groups,
    banner: state?.banner ?? { kind: "none" },
    usage: subscription?.usage?.vehicles ?? null,
    unread,
    notifications,
    currency,
  };
}

async function loadCurrency(request: Request): Promise<Preferences["currencyView"] | null> {
  const response = await handleGetPreferences(request, getDeps());
  return response.ok ? ((await response.json()) as { preferences: Preferences }).preferences.currencyView : null;
}

/** Reuses the billing API logic, including its own permission check. */
async function loadSubscription(request: Request): Promise<SubscriptionResponse | null> {
  const response = await handleGetSubscription(request, getBillingDeps());
  return response.ok ? ((await response.json()) as SubscriptionResponse) : null;
}