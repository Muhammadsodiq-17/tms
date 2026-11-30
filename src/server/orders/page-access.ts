import type { PermissionAction, PermissionArea } from "@prisma/client";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { LOCALE_COOKIE, resolveLocale, type AppLocale } from "@/lib/i18n";
import { requirePermission } from "@/server/auth/guards";
import { ApiError } from "@/server/http";
import { getOrdersDeps } from "./deps";
import { resolveActor } from "./handlers";
import type { OrdersActor, OrdersDeps } from "./ports";

export type OrdersPage =
  | { allowed: true; deps: OrdersDeps; actor: OrdersActor; locale: AppLocale }
  | { allowed: false; locale: AppLocale };

/**
 * Runs the same guard as the API before a page loads any data: no session sends the visitor to the login
 * page, a missing permission shows a notice. Unlike the directory pages it also yields the user id and the
 * driver profile, which the order pages need to scope what a driver may see.
 */
export async function requireOrdersPage(area: PermissionArea, action: PermissionAction): Promise<OrdersPage> {
  const store = await cookies();
  const locale = resolveLocale(store.get(LOCALE_COOKIE)?.value);
  const deps = getOrdersDeps();
  const request = new Request(`${deps.appUrl}/`, { headers: { cookie: store.toString() } });
  try {
    const ctx = await requirePermission(area, action)(request, deps);
    return { allowed: true, deps, actor: await resolveActor(deps, ctx), locale };
  } catch (error) {
    if (error instanceof ApiError && error.status === 403 && error.code === "FORBIDDEN") return { allowed: false, locale };
    if (error instanceof ApiError) redirect("/login");
    throw error;
  }
}