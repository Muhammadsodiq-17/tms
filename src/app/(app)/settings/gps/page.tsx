import { requirePermission } from "@/server/auth/guards";
import { getGpsDeps } from "@/server/gps/deps";
import { pageContext } from "@/server/gps/page-context";
import { GpsSettings } from "./gps-settings";

export const dynamic = "force-dynamic";

export default async function GpsSettingsPage() {
  const deps = getGpsDeps();
  const { request, m } = await pageContext(deps.appUrl);
  const ctx = await requirePermission("SETTINGS", "VIEW")(request, deps).catch(() => null);
  if (ctx === null || ctx.role === "DRIVER") return <p>{m["access.denied"]}</p>;
  return (
    <>
      <h1 className="text-2xl font-semibold">{m["settings.title"]}</h1>
      {!(await deps.hasGps(ctx.companyId)) && <p>{m["map.addon"]}</p>}
      <GpsSettings m={m} isOwner={ctx.role === "OWNER"} appUrl={deps.appUrl} />
    </>
  );
}