import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { PlanRequestsPanel } from "@/components/app/plan-requests-panel";
import { appMessages } from "@/lib/i18n/app-messages";
import { planRequestMessages } from "@/lib/i18n/plan-request-messages";
import { requireSuperadmin } from "@/server/auth/require-superadmin";
import { getDeps } from "@/server/deps";
import { ApiError } from "@/server/http";

export default async function PlanRequestsPage() {
  const cookie = (await headers()).get("cookie") ?? "";
  const deps = getDeps();
  let userId: string;
  try {
    ({ userId } = await requireSuperadmin(new Request("http://internal/admin", { headers: { cookie } }), deps));
  } catch (error) {
    if (error instanceof ApiError) notFound();
    throw error;
  }
  const locale = (await deps.users.findById(userId))?.locale ?? "uz";
  const t = planRequestMessages[locale];
  return (
    <>
      <h1 className="mb-4 text-2xl font-bold text-ink">{t["admin.title"]}</h1>
      <PlanRequestsPanel t={t} error={appMessages[locale]["admin.error"]} />
    </>
  );
}
