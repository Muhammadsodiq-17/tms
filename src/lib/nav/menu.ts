import type { Feature } from "@/server/plans/ports";

export type MenuGroupId = "main" | "operations" | "resources" | "finance" | "advanced";

export type MenuItemId =
  | "dashboard" | "driver"
  | "orders" | "clients" | "cargoBoard" | "schedule"
  | "drivers" | "vehicles" | "map" | "inventory"
  | "documents" | "invoices" | "payments" | "expenses" | "payroll" | "calculator"
  | "reports" | "routing" | "company" | "billing";

export interface MenuItem {
  id: MenuItemId;
  group: MenuGroupId;
  href: string;
  /** false until the page exists. */
  available: boolean;
  feature?: Feature;
}

export const UPGRADE_HREF = "/settings/billing";

const GROUP_ORDER: readonly MenuGroupId[] = ["main", "operations", "resources", "finance", "advanced"];

export const MENU_ITEMS: readonly MenuItem[] = [
  { id: "dashboard", group: "main", href: "/dashboard", available: true },
  { id: "driver", group: "main", href: "/driver", available: true },
  { id: "orders", group: "operations", href: "/orders", available: true },
  { id: "clients", group: "operations", href: "/clients", available: true },
  { id: "cargoBoard", group: "operations", href: "/cargo-board", available: false },
  { id: "schedule", group: "operations", href: "/schedule", available: false },
  { id: "drivers", group: "resources", href: "/drivers", available: true },
  { id: "vehicles", group: "resources", href: "/vehicles", available: true },
  { id: "map", group: "resources", href: "/map", available: true, feature: "gps" },
  { id: "inventory", group: "resources", href: "/inventory", available: true, feature: "inventory" },
  { id: "documents", group: "finance", href: "/documents", available: true },
  { id: "invoices", group: "finance", href: "/invoices", available: true },
  { id: "payments", group: "finance", href: "/payments", available: true },
  { id: "expenses", group: "finance", href: "/expenses", available: true },
  { id: "payroll", group: "finance", href: "/payroll", available: false },
  { id: "calculator", group: "finance", href: "/calculator", available: false },
  { id: "reports", group: "advanced", href: "/reports", available: false, feature: "analytics" },
  { id: "routing", group: "advanced", href: "/routing", available: true, feature: "routing" },
  { id: "company", group: "advanced", href: "/company", available: false },
  { id: "billing", group: "advanced", href: UPGRADE_HREF, available: true },
];

export interface MenuAccess {
  /** Server-side answer from the permission engine. */
  can(id: MenuItemId): Promise<boolean>;
  has(feature: Feature): Promise<boolean>;
}

export interface ResolvedItem {
  id: MenuItemId;
  href: string;
  locked: boolean;
}

export interface ResolvedGroup {
  id: MenuGroupId;
  items: ResolvedItem[];
}

export async function resolveMenu(
  access: MenuAccess,
  items: readonly MenuItem[] = MENU_ITEMS,
): Promise<ResolvedGroup[]> {
  const resolved = await Promise.all(
    items.map(async (item) => {
      if (!item.available || !(await access.can(item.id))) return null;
      const locked = item.feature !== undefined && !(await access.has(item.feature));
      return { id: item.id, group: item.group, href: locked ? UPGRADE_HREF : item.href, locked };
    }),
  );

  return GROUP_ORDER.map((group) => ({
    id: group,
    items: resolved.flatMap((item) =>
      item !== null && item.group === group ? [{ id: item.id, href: item.href, locked: item.locked }] : [],
    ),
  })).filter((group) => group.items.length > 0);
}

/** The first four allowed items by priority; the fifth tab is always "More". */
const TAB_PRIORITY: readonly MenuItemId[] = [
  "dashboard", "orders", "clients", "vehicles", "driver", "drivers", "documents", "expenses",
];

export function bottomTabs(groups: readonly ResolvedGroup[]): ResolvedItem[] {
  const open = groups.flatMap((group) => group.items).filter((item) => !item.locked);
  return TAB_PRIORITY.flatMap((id) => open.filter((item) => item.id === id)).slice(0, 4);
}