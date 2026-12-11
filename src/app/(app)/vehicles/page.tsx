import Link from "next/link";
import { ArchiveButton } from "@/components/app/archive-button";
import { FormPanel } from "@/components/app/form-panel";
import {
  Badge,
  CARD_CLASS,
  CardList,
  EmptyState,
  FilterBar,
  ForbiddenNotice,
  NoResults,
  PageHeader,
  PlanUsageBar,
  SELECT_CLASS,
} from "@/components/app/ui";
import { vehicleFields, vehicleInitial } from "@/lib/app-fields";
import { buildListHref, emptyValues, expiryBadge, localizedName, pickErrorMessages } from "@/lib/app-ui";
import { appMessages } from "@/lib/i18n/app-messages";
import { fillTemplate } from "@/lib/i18n/auth-messages";
import { formatPlate } from "@/lib/plate";
import { canDo, requirePageAccess } from "@/server/domain/page-context";
import { kindIdFromParams, listQueryFromParams, type PageParams } from "@/server/domain/params";
import { getPlanUsage } from "@/server/plans/limits";
import { listVehicles } from "@/server/vehicles/service";

export default async function VehiclesPage({ searchParams }: { searchParams: Promise<PageParams> }) {
  const access = await requirePageAccess("VEHICLES", "VIEW");
  const m = appMessages[access.locale];
  if (!access.allowed) return <ForbiddenNotice messages={m} />;

  const { ctx } = access;
  const params = await searchParams;
  const query = { ...listQueryFromParams(params), kindId: kindIdFromParams(params) };
  const [page, allKinds, canEdit, usage] = await Promise.all([
    listVehicles(ctx.deps, ctx.companyId, query),
    ctx.deps.vehicleKinds.list(ctx.companyId, "all"),
    canDo(ctx, "VEHICLES", "EDIT"),
    getPlanUsage(ctx.deps.plans, ctx.companyId, ctx.deps.now()).catch(() => null),
  ]);

  const activeKinds = allKinds.filter((kind) => kind.isActive);
  const fields = vehicleFields(m, ctx.locale, activeKinds);
  const errors = pickErrorMessages(m);
  const labels = { save: m["common.save"], saving: m["common.saving"], cancel: m["common.cancel"] };
  const filtered = query.q !== null || query.status !== "active" || query.kindId !== null;
  const canAdd = canEdit && activeKinds.length > 0 && usage?.status !== "EXPIRED" && (usage === null || usage.vehicles.used < usage.vehicles.max);
  const firstKind = activeKinds[0];
  const addInitial = { ...emptyValues(fields), kindId: firstKind?.id ?? "" };

  const addPanel = canAdd ? (
    <FormPanel
      buttonLabel={m["vehicles.add"]}
      variant="primary"
      endpoint="/api/vehicles"
      method="POST"
      fields={fields}
      initial={addInitial}
      errors={errors}
      labels={labels}
      testId="add-vehicle"
    />
  ) : null;

  const usageBar =
    usage === null ? null : (
      <PlanUsageBar
        messages={m}
        used={usage.vehicles.used}
        max={usage.vehicles.max}
        status={usage.status}
        planName={usage.plan.name}
        trialEndsAt={usage.trialEndsAt === null ? null : usage.trialEndsAt.toISOString().slice(0, 10)}
      />
    );

  if (page.total === 0 && !filtered) {
    return (
      <>
        {usageBar}
        <EmptyState title={m["vehicles.empty.title"]} text={activeKinds.length === 0 ? m["vehicles.noKinds"] : m["vehicles.empty.text"]}>
          {addPanel}
        </EmptyState>
      </>
    );
  }

  return (
    <>
      <PageHeader title={m["vehicles.title"]} total={page.total} messages={m} action={addPanel} />
      {usageBar}
      <FilterBar action="/vehicles" q={query.q} status={query.status} placeholder={m["vehicles.search.placeholder"]} messages={m}>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">{m["vehicles.filter.kind"]}</span>
          <select name="kindId" defaultValue={query.kindId ?? ""} data-testid="filter-kind" className={SELECT_CLASS}>
            <option value="">{m["vehicles.filter.allKinds"]}</option>
            {allKinds.map((kind) => (
              <option key={kind.id} value={kind.id}>
                {localizedName(kind, ctx.locale)}
              </option>
            ))}
          </select>
        </label>
      </FilterBar>
      {page.items.length === 0 ? (
        <NoResults messages={m} resetHref={buildListHref("/vehicles", {})} />
      ) : (
        <CardList>
          {page.items.map(({ vehicle, expiry }) => {
            const badge = expiryBadge(m, expiry);
            return (
              <li key={vehicle.id} data-testid="vehicle-card" className={CARD_CLASS}>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-2xl font-bold tracking-wide" data-testid="vehicle-plate">
                      <Link href={`/vehicles/${vehicle.id}`} className="underline-offset-4 hover:underline">{formatPlate(vehicle.plate)}</Link>
                    </p>
                    <p className="text-sm text-muted">{localizedName(vehicle.kind, ctx.locale)}</p>
                  </div>
                  {vehicle.isActive ? null : <Badge tone="muted">{m["common.status.archived"]}</Badge>}
                </div>
                <p className="text-sm">
                  {[vehicle.make, vehicle.model, vehicle.year === null ? null : String(vehicle.year)]
                    .filter((part): part is string => part !== null)
                    .join(" ")}
                </p>
                <div className="flex flex-wrap gap-2">
                  <Badge tone="muted">{fillTemplate(m["vehicles.capacity"], { kg: vehicle.capacityKg })}</Badge>
                  {vehicle.gpsDeviceId === null ? null : <Badge tone="muted">GPS · {vehicle.gpsDeviceId}</Badge>}
                  {badge === null ? null : (
                    <Badge tone={badge.tone} testId="expiry-badge">
                      {badge.text}
                    </Badge>
                  )}
                </div>
                {canEdit ? (
                  <div className="flex flex-wrap items-start gap-4">
                    <FormPanel
                      buttonLabel={m["common.edit"]}
                      variant="link"
                      endpoint={`/api/vehicles/${vehicle.id}`}
                      method="PATCH"
                      fields={fields}
                      initial={vehicleInitial(vehicle)}
                      errors={errors}
                      labels={labels}
                      testId={`edit-vehicle-${vehicle.id}`}
                    />
                    <ArchiveButton
                      endpoint={`/api/vehicles/${vehicle.id}`}
                      isActive={vehicle.isActive}
                      archiveLabel={m["common.archive"]}
                      restoreLabel={m["common.restore"]}
                      errors={errors}
                      testId={`vehicle-${vehicle.id}`}
                    />
                  </div>
                ) : null}
              </li>
            );
          })}
        </CardList>
      )}
    </>
  );
}
