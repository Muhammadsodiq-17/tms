import { ArchiveButton } from "@/components/app/archive-button";
import { FormPanel } from "@/components/app/form-panel";
import { Badge, CARD_CLASS, CardList, EmptyState, FilterBar, ForbiddenNotice, NoResults, PageHeader } from "@/components/app/ui";
import { driverFields, driverInitial } from "@/lib/app-fields";
import { emptyValues, expiryBadge, pickErrorMessages } from "@/lib/app-ui";
import { appMessages } from "@/lib/i18n/app-messages";
import { fillTemplate } from "@/lib/i18n/auth-messages";
import { listDrivers, listLinkableUsers } from "@/server/drivers/service";
import { canDo, requirePageAccess } from "@/server/domain/page-context";
import { listQueryFromParams, type PageParams } from "@/server/domain/params";

export default async function DriversPage({ searchParams }: { searchParams: Promise<PageParams> }) {
  const access = await requirePageAccess("DRIVERS", "VIEW");
  const m = appMessages[access.locale];
  if (!access.allowed) return <ForbiddenNotice messages={m} />;

  const { ctx } = access;
  const query = listQueryFromParams(await searchParams);
  const canEdit = await canDo(ctx, "DRIVERS", "EDIT");
  const [page, linkable] = await Promise.all([
    listDrivers(ctx.deps, ctx.companyId, query),
    canEdit ? listLinkableUsers(ctx.deps, ctx.companyId) : Promise.resolve([]),
  ]);

  const errors = pickErrorMessages(m);
  const labels = { save: m["common.save"], saving: m["common.saving"], cancel: m["common.cancel"] };
  const createFields = driverFields(m, linkable);
  const filtered = query.q !== null || query.status !== "active";

  const addPanel = canEdit ? (
    <FormPanel
      buttonLabel={m["drivers.add"]}
      variant="primary"
      endpoint="/api/drivers"
      method="POST"
      fields={createFields}
      initial={emptyValues(createFields)}
      errors={errors}
      labels={labels}
      testId="add-driver"
    />
  ) : null;

  if (page.total === 0 && !filtered) {
    return (
      <EmptyState title={m["drivers.empty.title"]} text={m["drivers.empty.text"]}>
        {addPanel}
      </EmptyState>
    );
  }

  return (
    <>
      <PageHeader title={m["drivers.title"]} total={page.total} messages={m} action={addPanel} />
      <FilterBar action="/drivers" q={query.q} status={query.status} placeholder={m["drivers.search.placeholder"]} messages={m} />
      {page.items.length === 0 ? (
        <NoResults messages={m} resetHref="/drivers" />
      ) : (
        <CardList>
          {page.items.map(({ driver, expiry }) => {
            const badge = expiryBadge(m, expiry);
            // The linked user must stay selectable when editing, besides the users that are still free.
            const editFields = driverFields(m, driver.user === null ? linkable : [driver.user, ...linkable]);
            return (
              <li key={driver.id} data-testid="driver-card" className={CARD_CLASS}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate text-lg font-bold">{driver.fullName}</p>
                    <p className="text-sm text-muted">{driver.phone}</p>
                  </div>
                  {driver.isActive ? null : <Badge tone="muted">{m["common.status.archived"]}</Badge>}
                </div>
                <div className="flex flex-wrap gap-2">
                  {driver.licenseNumber === null ? null : (
                    <Badge tone="muted">{fillTemplate(m["drivers.license"], { number: driver.licenseNumber })}</Badge>
                  )}
                  {driver.user === null ? null : <Badge tone="muted">{fillTemplate(m["drivers.linked"], { name: driver.user.fullName })}</Badge>}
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
                      endpoint={`/api/drivers/${driver.id}`}
                      method="PATCH"
                      fields={editFields}
                      initial={driverInitial(driver)}
                      errors={errors}
                      labels={labels}
                      testId={`edit-driver-${driver.id}`}
                    />
                    <ArchiveButton
                      endpoint={`/api/drivers/${driver.id}`}
                      isActive={driver.isActive}
                      archiveLabel={m["common.archive"]}
                      restoreLabel={m["common.restore"]}
                      errors={errors}
                      testId={`driver-${driver.id}`}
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