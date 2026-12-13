export const SESSION_COOKIE = "tms_session";
export const SIGNUP_COOKIE = "tms_signup";
export const DEFAULT_AFTER_LOGIN_PATH = "/dashboard";

export const PROTECTED_PREFIXES: readonly string[] = [
  "/dashboard",
  "/orders",
  "/cargo-board",
  "/schedule",
  "/clients",
  "/vehicles",
  "/drivers",
  "/documents",
  "/invoices",
  "/payments",
  "/expenses",
  "/payroll",
  "/fuel",
  "/maintenance",
  "/inventory",
  "/reports",
  "/calculator",
  "/routing",
  "/tracking",
  "/map",
  "/driver",
  "/notifications",
  "/onboarding",
  "/settings",
  "/settings/billing",
  "/superadmin",
  "/admin",
];

export function isProtectedPath(pathname: string): boolean {
  return PROTECTED_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

/** Only same-site relative paths are accepted as a post-login target (blocks open redirects). */
export function safeNextPath(value: string | null | undefined): string {
  if (value === null || value === undefined) return DEFAULT_AFTER_LOGIN_PATH;
  if (value.length > 300 || !value.startsWith("/") || value.startsWith("//") || value.includes("\\")) {
    return DEFAULT_AFTER_LOGIN_PATH;
  }
  if (value === "/api" || value.startsWith("/api/")) return DEFAULT_AFTER_LOGIN_PATH;
  if ([...value].some((char) => char.charCodeAt(0) < 32)) return DEFAULT_AFTER_LOGIN_PATH;
  return value;
}