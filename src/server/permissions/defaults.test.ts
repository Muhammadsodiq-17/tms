import { describe, expect, it } from "vitest";
import {
  PERMISSION_ACTIONS,
  PERMISSION_AREAS,
  TENANT_ROLES,
  buildDefaultPermissionRows,
  isDefaultAllowed,
} from "./defaults";

describe("isDefaultAllowed", () => {
  it("always allows OWNER and never SUPERADMIN", () => {
    for (const area of PERMISSION_AREAS) {
      for (const action of PERMISSION_ACTIONS) {
        expect(isDefaultAllowed("OWNER", area, action)).toBe(true);
        expect(isDefaultAllowed("SUPERADMIN", area, action)).toBe(false);
      }
    }
  });

  it("agrees with the seeded matrix rows", () => {
    for (const row of buildDefaultPermissionRows("c")) {
      expect(isDefaultAllowed(row.role, row.area, row.action)).toBe(row.allowed);
    }
  });

  it("gives staff roles the expected USERS access", () => {
    expect(isDefaultAllowed("MANAGER", "USERS", "VIEW")).toBe(true);
    expect(isDefaultAllowed("MANAGER", "USERS", "EDIT")).toBe(false);
    for (const role of TENANT_ROLES.filter((candidate) => !["OWNER", "MANAGER"].includes(candidate))) {
      expect(isDefaultAllowed(role, "USERS", "VIEW")).toBe(false);
    }
  });
});