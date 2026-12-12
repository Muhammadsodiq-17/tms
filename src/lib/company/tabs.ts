import type { PermissionArea, Role } from "@prisma/client";
import type { Feature } from "@/server/plans/ports";
import type { AreaGrants } from "@/server/permissions/engine";

export type CompanyTab = "profile" | "company" | "team" | "plan" | "settings" | "permissions";
export type SettingId = "cargoRules" | "documentControl" | "gps" | "currency" | "notifications";

const TABS: ReadonlyArray<{ id: CompanyTab; href: string; area?: PermissionArea; ownerOnly?: boolean }> = [
  { id: "profile", href: "/company?tab=profile" },
  { id: "company", href: "/company?tab=company", area: "SETTINGS" },
  { id: "team", href: "/company/team", area: "USERS" },
  { id: "plan", href: "/settings/billing", area: "SETTINGS" },
  { id: "settings", href: "/company?tab=settings" },
  { id: "permissions", href: "/company?tab=permissions", ownerOnly: true },
];

const SETTINGS: ReadonlyArray<{ id: SettingId; href: string; area?: PermissionArea; feature?: Feature }> = [
  { id: "cargoRules", href: "/settings/cargo-rules", area: "SETTINGS" },
  { id: "documentControl", href: "/settings/document-control", area: "SETTINGS" },
  { id: "gps", href: "/settings/gps", area: "SETTINGS", feature: "gps" },
  { id: "currency", href: "/settings/currency", area: "FINANCE" },
  { id: "notifications", href: "/settings/notifications" },
];

const allowed = (grants: AreaGrants, area: PermissionArea | undefined): boolean =>
  area === undefined || (grants[area]?.includes("VIEW") ?? false);

/** The permissions tab is for the OWNER only; without a role it stays hidden. */
export const visibleTabs = (grants: AreaGrants, role?: Role) =>
  TABS.filter((tab) => (tab.ownerOnly !== true || role === "OWNER") && allowed(grants, tab.area));
export const visibleSettings = (grants: AreaGrants) => SETTINGS.filter((item) => allowed(grants, item.area));