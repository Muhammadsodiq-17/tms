import type { PermissionAction, PermissionArea, Role } from "@prisma/client";
import { DEFAULT_ROLE_GRANTS } from "@/lib/defaults";

export {
  DEFAULT_ROLE_GRANTS,
  PERMISSION_ACTIONS,
  PERMISSION_AREAS,
  TENANT_ROLES,
  buildDefaultPermissionRows,
} from "@/lib/defaults";
export type { PermissionRow, TenantRole } from "@/lib/defaults";

/** The seeded decision for one cell. OWNER is always allowed; SUPERADMIN has no tenant rows. */
export function isDefaultAllowed(role: Role, area: PermissionArea, action: PermissionAction): boolean {
  if (role === "OWNER") return true;
  if (role === "SUPERADMIN") return false;
  return DEFAULT_ROLE_GRANTS[role][area]?.includes(action) ?? false;
}