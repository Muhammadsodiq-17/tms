import { RoutePlanner } from "@/components/app/route-planner";
import { ForbiddenNotice, UpgradeNotice } from "@/components/app/ui";
import { pickErrorMessages } from "@/lib/app-ui";
import { appMessages } from "@/lib/i18n/app-messages";
import { requirePageAccess } from "@/server/domain/page-context";
import { hasFeature } from "@/server/plans/deps";
import { MAX_STOPS } from "@/server/routing/optimize";

export default async function RoutingPage() {
  const access = await requirePageAccess("ROUTING", "VIEW");
  const m = appMessages[access.locale];
  if (!access.allowed) return <ForbiddenNotice messages={m} />;

  const { ctx } = access;
  if (!(await hasFeature(ctx.companyId, "routing"))) {
    return <UpgradeNotice messages={m} text={m["addon.routing"]} />;
  }

  return (
    <>
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{m["routing.title"]}</h1>
        <p className="text-sm text-muted">{m["routing.intro"]}</p>
      </div>
      <RoutePlanner
        locale={ctx.locale}
        maxStops={MAX_STOPS}
        errors={pickErrorMessages(m)}
        labels={{
          start: m["routing.start"],
          stops: m["routing.stops"],
          name: m["routing.field.name"],
          lat: m["routing.field.lat"],
          lng: m["routing.field.lng"],
          addStop: m["routing.addStop"],
          removeStop: m["routing.removeStop"],
          calculate: m["routing.calculate"],
          calculating: m["routing.calculating"],
          result: m["routing.result"],
          total: m["routing.total"],
          leg: m["routing.leg"],
          estimate: m["routing.estimate"],
        }}
      />
    </>
  );
}