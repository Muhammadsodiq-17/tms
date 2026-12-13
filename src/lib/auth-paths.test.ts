import { describe, expect, it } from "vitest";
import { DEFAULT_AFTER_LOGIN_PATH, isProtectedPath, safeNextPath } from "./auth-paths";

describe("isProtectedPath", () => {
  it.each(["/dashboard", "/dashboard/x", "/orders/123", "/expenses", "/expenses/abc", "/settings/permissions", "/settings/billing", "/superadmin", "/calculator", "/calculator/x", "/payroll", "/payroll/x"])(
    "protects %s",
    (path) => expect(isProtectedPath(path)).toBe(true),
  );

  it.each(["/", "/login", "/track/abc", "/verify/abc", "/api/auth/me", "/ordersx", "/expensesx", "/dashboards", "/payrolls"])(
    "leaves %s public",
    (path) => expect(isProtectedPath(path)).toBe(false),
  );
});

describe("safeNextPath", () => {
  it("keeps safe relative paths", () => {
    expect(safeNextPath("/orders/5?tab=1")).toBe("/orders/5?tab=1");
  });

  it.each([null, undefined, "", "orders", "//evil.example", "https://evil.example", "/\\evil", "/api/auth/me", "/a\nb"])(
    "falls back for %j",
    (value) => expect(safeNextPath(value)).toBe(DEFAULT_AFTER_LOGIN_PATH),
  );

  it("rejects very long paths", () => {
    expect(safeNextPath(`/${"a".repeat(400)}`)).toBe(DEFAULT_AFTER_LOGIN_PATH);
  });
});
