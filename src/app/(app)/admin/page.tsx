import { AddOnCode, LeadStatus } from "@prisma/client";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AdminPanel } from "@/components/app/admin-panel";
import { IntegrationsPanel } from "@/components/app/integrations-panel";
import { appMessages } from "@/lib/i18n/app-messages";
import { planRequestMessages } from "@/lib/i18n/plan-request-messages";
import { requireSuperadmin } from "@/server/auth/require-superadmin";
import { getDeps } from "@/server/deps";
import { ApiError } from "@/server/http";

export default async function AdminPage() {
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
  const m = appMessages[locale];
  const t = {
    search: m["admin.search"], block: m["admin.block"], unblock: m["admin.unblock"], blocked: m["admin.blocked"],
    reason: m["admin.reason"], plan: m["admin.plan"], change: m["admin.change"], addons: m["admin.addons"],
    on: m["admin.on"], off: m["admin.off"], leads: m["admin.leads"], prev: m["admin.prev"],
    next: m["admin.next"], error: m["admin.error"],
  };
  return (
    <>
      <h1 className="mb-4 text-2xl font-bold text-ink">{m["admin.title"]}</h1>
      <Link href="/admin/plan-requests" className="mb-4 inline-block font-semibold underline underline-offset-2">
        {planRequestMessages[locale]["admin.title"]}
      </Link>
      <AdminPanel t={t} codes={Object.values(AddOnCode)} statuses={Object.values(LeadStatus)} />
      <IntegrationsPanel
        t={{
          title: m["admin.int.title"], check: m["admin.int.check"], note: m["admin.int.note"],
          stub: m["admin.int.stub"], live: m["admin.int.live"], ok: m["admin.int.ok"],
          fail: m["admin.int.fail"], skipped: m["admin.int.skipped"], error: m["admin.error"],
        }}
      />
    </>
  );
}
