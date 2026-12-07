import { requirePermission } from "@/server/auth/guards";
import { getGpsDeps } from "@/server/gps/deps";
import { pageContext } from "@/server/gps/page-context";
import { MapView } from "./map-view";

export const dynamic = "force-dynamic";

export default async function MapPage() {
  const deps = getGpsDeps();
  const { request, m } = await pageContext(deps.appUrl);
  const ctx = await requirePermission("VEHICLES", "VIEW")(request, deps).catch(() => null);
  if (ctx === null || ctx.role === "DRIVER") return <p>{m["access.denied"]}</p>;
  if (!(await deps.hasGps(ctx.companyId))) return <p>{m["map.addon"]}</p>;
  return (
    <>
      <h1 className="text-2xl font-semibold">{m["map.title"]}</h1>
      <MapView m={m} />
    </>
  );
}