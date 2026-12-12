import type { Role } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { buildDefaultPermissionRows, isDefaultAllowed, TENANT_ROLES } from "@/server/permissions/defaults";
import { createPermissionEngine } from "@/server/permissions/engine";
import type { KeyValueStore } from "@/server/kv";
import type { PermissionRepo } from "@/server/ports";
import { visibleSettings, visibleTabs } from "./tabs";

function grantsOf(role: Role) {
  const kv = { get: async () => null, set: async () => undefined, incr: async () => 1 };
  const repo = { listByCompany: async () => buildDefaultPermissionRows("c1") };
  return createPermissionEngine({ kv: kv as unknown as KeyValueStore, repo: repo as unknown as PermissionRepo }).grantsFor("c1", role);
}

describe("company tabs", () => {
  it.each([...TENANT_ROLES])("follow the default matrix for %s", async (role) => {
    const settings = isDefaultAllowed(role, "SETTINGS", "VIEW");
    const expected = [
      "profile",
      ...(settings ? ["company"] : []),
      ...(isDefaultAllowed(role, "USERS", "VIEW") ? ["team"] : []),
      ...(settings ? ["plan"] : []),
      "settings",
      ...(role === "OWNER" ? ["permissions"] : []),
    ];
    expect(visibleTabs(await grantsOf(role), role).map((tab) => tab.id)).toEqual(expected);
  });

  it("leaves only personal settings without any grant", () => {
    expect(visibleSettings({}).map((item) => item.id)).toEqual(["notifications"]);
  });
});