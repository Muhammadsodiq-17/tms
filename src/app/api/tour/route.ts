import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireCompany } from "@/server/auth/guards";
import { getDeps } from "@/server/deps";
import { assertSameOrigin, handle, jsonResponse, readJson } from "@/server/http";
import { getTour, saveTour, TOUR_STEPS } from "@/server/tour/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("step"), step: z.number().int().min(1).max(TOUR_STEPS.length) }),
  z.object({ action: z.literal("complete") }),
  z.object({ action: z.literal("dismiss") }),
]);

export function GET(request: Request): Promise<Response> {
  return handle(async () => {
    const { user } = await requireCompany(request, getDeps());
    return jsonResponse({ tour: await getTour(prisma, user.id) });
  });
}

export function POST(request: Request): Promise<Response> {
  return handle(async () => {
    const deps = getDeps();
    assertSameOrigin(request, deps.appUrl);
    const { user, companyId } = await requireCompany(request, deps);
    await saveTour(prisma, { companyId, userId: user.id }, await readJson(request, schema));
    return jsonResponse({ ok: true });
  });
}