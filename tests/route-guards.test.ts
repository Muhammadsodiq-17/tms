import { readdirSync } from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { buildDefaultPermissionRows } from "@/lib/defaults";
import { APP_URL, createTestWorld } from "./helpers/memory";

const holder = vi.hoisted(() => ({ deps: undefined as unknown }));
vi.mock("@/server/deps", () => ({ getDeps: () => holder.deps }));

const ROOT = path.resolve(process.cwd(), "src/app/api");
const ROUTES = readdirSync(ROOT, { recursive: true, encoding: "utf8" })
  .map((file) => file.replaceAll("\\", "/"))
  .filter((file) => file.endsWith("/route.ts"))
  .map((file) => file.slice(0, -"/route.ts".length));

// No session by design. Each has its own check (OTP, signup ticket, QR token, webhook secret).
const PUBLIC = ["health", "auth/request-otp", "auth/verify-otp", "auth/logout", "company", "public/verify/[qrToken]", "telegram/webhook"];
// Any signed-in user, or an API key: no role check expected.
const NO_ROLE_CHECK = ["auth/me", "me/preferences", "notifications", "notifications/preferences", "push/subscribe", "telegram/link", "tour", "gps/ingest"];

// Methods open to any signed-in user although the same route has role-checked writes.
const OPEN_METHODS: Record<string, readonly string[]> = { "onboarding/demo": ["GET"] };

let managerCookie = "";

beforeAll(async () => {
  const world = createTestWorld();
  holder.deps = world.deps;
  const { companyId } = world.addCompany("A", "+998901111111");
  const manager = world.addUser({ companyId, role: "MANAGER", phone: "+998902222222", status: "ACTIVE" });
  world.permissionCells.set(companyId, buildDefaultPermissionRows(companyId).map((row) => ({ ...row, allowed: false })));
  managerCookie = await world.cookieFor(manager.id);
});

async function statuses(route: string, cookie: string, skip: readonly string[] = []): Promise<Array<{ method: string; status: number }>> {
  const file = `${ROOT.replaceAll("\\", "/")}/${route}/route.ts`;
  const mod = (await import(/* @vite-ignore */ file)) as Record<string, unknown>;
  const results: Array<{ method: string; status: number }> = [];
  for (const method of ["GET", "POST", "PUT", "PATCH", "DELETE"]) {
    const handler = mod[method];
    if (typeof handler !== "function" || skip.includes(method)) continue;
    const request = new Request(`${APP_URL}/api/${route}`, {
      method,
      headers: { cookie, origin: APP_URL, "content-type": "application/json" },
      body: method === "GET" ? undefined : "{}",
    });
    const params = Promise.resolve({ id: "x", orderId: "x", vehicleId: "x", logId: "x", recordId: "x" });
    const response = (await handler(request, { params })) as Response;
    results.push({ method, status: response.status });
  }
  return results;
}

describe("every API route", () => {
  it.each(ROUTES.filter((route) => !PUBLIC.includes(route)))("%s rejects anonymous calls", async (route) => {
    for (const result of await statuses(route, "")) expect(result).toEqual({ method: result.method, status: 401 });
  }, 30_000);

  it.each(ROUTES.filter((route) => !PUBLIC.includes(route) && !NO_ROLE_CHECK.includes(route)))(
    "%s rejects a role without permission",
    async (route) => {
      for (const result of await statuses(route, managerCookie, OPEN_METHODS[route] ?? [])) {
        expect(result).toEqual({ method: result.method, status: 403 });
      }
    },
    30_000,
  );
});