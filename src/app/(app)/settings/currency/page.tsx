import { requirePermission } from "@/server/auth/guards";
import { getCurrencyDeps } from "@/server/currency/deps";
import { currencyPageContext } from "@/server/currency/page-context";
import { CurrencySettings } from "./currency-settings";

export const dynamic = "force-dynamic";

export default async function CurrencySettingsPage() {
  const deps = getCurrencyDeps();
  const { request, m } = await currencyPageContext(deps.appUrl);
  const ctx = await requirePermission("FINANCE", "VIEW")(request, deps).catch(() => null);
  if (ctx === null) return <p>{m["access.denied"]}</p>;
  const canEdit = await deps.engine.can(ctx.companyId, ctx.role, "FINANCE", "EDIT");
  return (
    <>
      <h1 className="text-2xl font-semibold">{m.title}</h1>
      <p>{m.intro}</p>
      <CurrencySettings m={m} canEdit={canEdit} />
    </>
  );
}