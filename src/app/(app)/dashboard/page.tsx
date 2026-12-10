import { requirePermission } from "@/server/auth/guards";
import { getReportsDeps } from "@/server/reports/deps";
import { reportPageContext } from "@/server/reports/page-context";
import { DashboardView } from "./dashboard-view";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const deps = getReportsDeps();
  const { request, m, locale } = await reportPageContext();
  const ctx = await requirePermission("REPORTS", "VIEW")(request, deps).catch(() => null);
  if (ctx === null) return <p>{m["access.denied"]}</p>;
  return (
    <>
      <h1 className="text-2xl font-semibold">{m.title}</h1>
      <DashboardView m={m} locale={locale} />
    </>
  );
}