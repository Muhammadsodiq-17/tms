import { prisma } from "@/lib/prisma";
import { requireCompany, requirePermission } from "@/server/auth/guards";
import { getDeps } from "@/server/deps";
import { assertSameOrigin, handle, jsonResponse } from "@/server/http";
import { createDemoData, removeDemoData } from "@/server/onboarding/demo-data";
import { getOnboardingStatus } from "@/server/onboarding/service";
import { getEntitlementDeps } from "@/server/plans/deps";
import { requireWritable } from "@/server/plans/writable";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function guardWrite(request: Request) {
  const deps = getDeps();
  assertSameOrigin(request, deps.appUrl);
  const ctx = await requirePermission("SETTINGS", "EDIT")(request, deps);
  // AppDeps has no entitlements, and requireWritable skips the check without them.
  await requireWritable(
    request,
    { sessions: deps.sessions, users: deps.users, entitlements: getEntitlementDeps().entitlements },
    ctx,
  );
  return ctx;
}

export function GET(request: Request): Promise<Response> {
  return handle(async () => {
    const { companyId } = await requireCompany(request, getDeps());
    return jsonResponse({ onboarding: await getOnboardingStatus(prisma, companyId) });
  });
}

export function POST(request: Request): Promise<Response> {
  return handle(async () => {
    const ctx = await guardWrite(request);
    await createDemoData(prisma, ctx.companyId, ctx.userId);
    return jsonResponse({ ok: true });
  });
}

export function DELETE(request: Request): Promise<Response> {
  return handle(async () => {
    const ctx = await guardWrite(request);
    return jsonResponse(await removeDemoData(prisma, ctx.companyId));
  });
}