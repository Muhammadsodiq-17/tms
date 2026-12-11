import { z } from "zod";
import { requirePermission, type GuardDeps } from "@/server/auth/guards";
import { assertSameOrigin, handle, jsonResponse, readJson } from "@/server/http";
import { optimizeRoute, type OptimizeDeps } from "./optimize";

export interface RoutingHandlerDeps extends GuardDeps, OptimizeDeps {
  readonly appUrl: string;
}

const stopSchema = z
  .object({ id: z.string().trim().min(1).max(64), lat: z.number(), lng: z.number() })
  .strict()
  .transform(({ id, lat, lng }) => ({ id, point: { lat, lng } }));

/** The array cap only bounds the payload; optimizeRoute applies the real stop limit. */
const optimizeSchema = z.object({ start: stopSchema, stops: z.array(stopSchema).max(100) }).strict();

export function handleOptimizeRoute(request: Request, deps: RoutingHandlerDeps): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const ctx = await requirePermission("ROUTING", "VIEW")(request, deps);
    const input = await readJson(request, optimizeSchema);
    const route = await optimizeRoute(deps, ctx.companyId, input);
    return jsonResponse({ route, provider: deps.provider.name });
  });
}