import { describe, expect, it } from "vitest";
import {
  CARGO_CATEGORIES,
  DEFAULT_DOCUMENT_POLICY,
  DEFAULT_NOTIFICATION_CHANNELS,
  DEMO_EXCHANGE_RATES,
  DEMO_USERS,
  PERMISSION_ACTIONS,
  PERMISSION_AREAS,
  TENANT_ROLES,
  VEHICLE_KINDS,
  buildDefaultCargoRules,
  buildDefaultPermissionRows,
} from "./defaults";
import { parseRate } from "./money";

describe("default permission matrix", () => {
  const rows = buildDefaultPermissionRows("company_a");

  it("has one row per tenant role, area and action", () => {
    expect(rows).toHaveLength(TENANT_ROLES.length * PERMISSION_AREAS.length * PERMISSION_ACTIONS.length);
    const keys = new Set(rows.map((row) => `${row.role}|${row.area}|${row.action}`));
    expect(keys.size).toBe(rows.length);
  });

  it("never seeds SUPERADMIN rows", () => {
    expect(rows.some((row) => row.role === "SUPERADMIN")).toBe(false);
  });

  it("scopes every row to the given company", () => {
    expect(rows.every((row) => row.companyId === "company_a")).toBe(true);
    expect(buildDefaultPermissionRows("company_b").every((row) => row.companyId === "company_b")).toBe(true);
  });

  it("allows OWNER everything", () => {
    const owner = rows.filter((row) => row.role === "OWNER");
    expect(owner.length).toBeGreaterThan(0);
    expect(owner.every((row) => row.allowed)).toBe(true);
  });

  it("keeps drivers out of finance, users and settings", () => {
    const blocked = rows.filter(
      (row) => row.role === "DRIVER" && ["FINANCE", "USERS", "SETTINGS", "CLIENTS"].includes(row.area),
    );
    expect(blocked.length).toBeGreaterThan(0);
    expect(blocked.every((row) => !row.allowed)).toBe(true);
  });

  it("lets only OWNER and MANAGER delete orders", () => {
    const deleters = rows
      .filter((row) => row.area === "ORDERS" && row.action === "DELETE" && row.allowed)
      .map((row) => row.role)
      .sort();
    expect(deleters).toEqual(["MANAGER", "OWNER"]);
  });

  it("lets accountants edit finance but not orders", () => {
    const find = (area: string, action: string) =>
      rows.find((row) => row.role === "ACCOUNTANT" && row.area === area && row.action === action);
    expect(find("FINANCE", "EDIT")?.allowed).toBe(true);
    expect(find("ORDERS", "EDIT")?.allowed).toBe(false);
  });
});

describe("vehicle kinds and cargo rules", () => {
  const rules = buildDefaultCargoRules();
  const allowedKinds = (categoryCode: string): string[] =>
    rules.filter((rule) => rule.categoryCode === categoryCode && rule.allowed).map((rule) => rule.kindCode);

  it("has unique codes", () => {
    expect(new Set(VEHICLE_KINDS.map((kind) => kind.code)).size).toBe(VEHICLE_KINDS.length);
    expect(new Set(CARGO_CATEGORIES.map((category) => category.code)).size).toBe(CARGO_CATEGORIES.length);
  });

  it("creates a row for every restricted category and vehicle kind", () => {
    const restricted = CARGO_CATEGORIES.filter((category) => !category.isUnrestricted);
    expect(rules).toHaveLength(restricted.length * VEHICLE_KINDS.length);
  });

  it("gives the unrestricted category no rules", () => {
    const unrestricted = CARGO_CATEGORIES.filter((category) => category.isUnrestricted);
    expect(unrestricted.map((category) => category.code)).toEqual(["OTHER"]);
    expect(rules.some((rule) => rule.categoryCode === "OTHER")).toBe(false);
  });

  it("allows fuel only in tankers", () => {
    expect(allowedKinds("FUEL")).toEqual(["TANKER"]);
  });

  it("allows medicine only in refrigerated vehicles", () => {
    expect(allowedKinds("MEDICINE")).toEqual(["REFRIGERATED"]);
  });

  it("allows every restricted category at least one vehicle kind", () => {
    for (const category of CARGO_CATEGORIES) {
      if (category.isUnrestricted) continue;
      expect(allowedKinds(category.code).length).toBeGreaterThan(0);
    }
  });

  it("only references known vehicle kinds", () => {
    const known = new Set<string>(VEHICLE_KINDS.map((kind) => kind.code));
    for (const category of CARGO_CATEGORIES) {
      for (const kind of category.allowedKinds) {
        expect(known.has(kind)).toBe(true);
      }
    }
  });
});

describe("document policy, notifications and demo data", () => {
  it("defaults to warn-only with a 30 day warning", () => {
    expect(DEFAULT_DOCUMENT_POLICY.mode).toBe("WARN_ONLY");
    expect(DEFAULT_DOCUMENT_POLICY.warnDaysBeforeExpiry).toBe(30);
  });

  it("enables in-app notifications by default", () => {
    expect(DEFAULT_NOTIFICATION_CHANNELS.IN_APP).toBe(true);
  });

  it("uses unique, clearly fake E.164 demo phones", () => {
    const phones = DEMO_USERS.map((user) => user.phone);
    expect(new Set(phones).size).toBe(phones.length);
    for (const phone of phones) {
      expect(phone).toMatch(/^\+998000\d{6}$/);
    }
  });

  it("has exactly one owner and a company-less superadmin", () => {
    expect(DEMO_USERS.filter((user) => user.role === "OWNER")).toHaveLength(1);
    const superadmin = DEMO_USERS.find((user) => user.role === "SUPERADMIN");
    expect(superadmin?.companyScoped).toBe(false);
    expect(DEMO_USERS.filter((user) => user.driverProfile).map((user) => user.role)).toEqual(["DRIVER"]);
  });

  it("has parseable positive demo exchange rates", () => {
    for (const entry of DEMO_EXCHANGE_RATES) {
      expect(parseRate(entry.rate) > 0n).toBe(true);
    }
  });
});