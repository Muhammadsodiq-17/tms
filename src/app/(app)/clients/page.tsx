import Link from "next/link";
import { ArchiveButton } from "@/components/app/archive-button";
import { FormPanel } from "@/components/app/form-panel";
import { Badge, CARD_CLASS, CardList, EmptyState, FilterBar, ForbiddenNotice, NoResults, PageHeader } from "@/components/app/ui";
import { clientFields, clientInitial } from "@/lib/app-fields";
import { debtBadges, emptyValues, pickErrorMessages } from "@/lib/app-ui";
import { appMessages } from "@/lib/i18n/app-messages";
import { listClients } from "@/server/clients/service";
import { canDo, requirePageAccess } from "@/server/domain/page-context";
import { listQueryFromParams, type PageParams } from "@/server/domain/params";

export default async function ClientsPage({ searchParams }: { searchParams: Promise<PageParams> }) {
  const access = await requirePageAccess("CLIENTS", "VIEW");
  const m = appMessages[access.locale];
  if (!access.allowed) return <ForbiddenNotice messages={m} />;

  const { ctx } = access;
  const query = listQueryFromParams(await searchParams);
  const [page, canEdit] = await Promise.all([
    listClients(ctx.deps, ctx.companyId, query),
    canDo(ctx, "CLIENTS", "EDIT"),
  ]);

  const fields = clientFields(m);
  const errors = pickErrorMessages(m);
  const labels = { save: m["common.save"], saving: m["common.saving"], cancel: m["common.cancel"] };
  const filtered = query.q !== null || query.status !== "active";
  const addPanel = canEdit ? (
    <FormPanel
      buttonLabel={m["clients.add"]}
      variant="primary"
      endpoint="/api/clients"
      method="POST"
      fields={fields}
      initial={emptyValues(fields)}
      errors={errors}
      labels={labels}
      testId="add-client"
    />
  ) : null;

  if (page.total === 0 && !filtered) {
    return (
      <EmptyState title={m["clients.empty.title"]} text={m["clients.empty.text"]}>
        {addPanel}
      </EmptyState>
    );
  }

  return (
    <>
      <PageHeader title={m["clients.title"]} total={page.total} messages={m} action={addPanel} />
      <FilterBar action="/clients" q={query.q} status={query.status} placeholder={m["clients.search.placeholder"]} messages={m} />
      {page.items.length === 0 ? (
        <NoResults messages={m} resetHref="/clients" />
      ) : (
        <CardList>
          {page.items.map(({ client, debt }) => (
            <li key={client.id} data-testid="client-card" className={CARD_CLASS}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <Link href={`/clients/${client.id}`} data-testid="client-link" className="block truncate text-lg font-bold hover:underline">
                    {client.name}
                  </Link>
                  <p className="truncate text-sm text-muted">
                    {[client.city, client.phone, client.email].filter((part): part is string => part !== null).join(" · ")}
                  </p>
                </div>
                {client.isActive ? null : <Badge tone="muted">{m["common.status.archived"]}</Badge>}
              </div>
              <div className="flex flex-wrap gap-2">
                {debtBadges(m, ctx.locale, debt).map((badge) => (
                  <Badge key={badge.text} tone={badge.tone} testId="debt-badge">
                    {badge.text}
                  </Badge>
                ))}
              </div>
              {canEdit ? (
                <div className="flex flex-wrap items-start gap-4">
                  <FormPanel
                    buttonLabel={m["common.edit"]}
                    variant="link"
                    endpoint={`/api/clients/${client.id}`}
                    method="PATCH"
                    fields={fields}
                    initial={clientInitial(client)}
                    errors={errors}
                    labels={labels}
                    testId={`edit-client-${client.id}`}
                  />
                  <ArchiveButton
                    endpoint={`/api/clients/${client.id}`}
                    isActive={client.isActive}
                    archiveLabel={m["common.archive"]}
                    restoreLabel={m["common.restore"]}
                    errors={errors}
                    testId={`client-${client.id}`}
                  />
                </div>
              ) : null}
            </li>
          ))}
        </CardList>
      )}
    </>
  );
}