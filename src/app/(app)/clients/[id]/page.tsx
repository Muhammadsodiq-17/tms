import Link from "next/link";
import { notFound } from "next/navigation";
import { ArchiveButton } from "@/components/app/archive-button";
import { FormPanel } from "@/components/app/form-panel";
import { Badge, CARD_CLASS, ForbiddenNotice } from "@/components/app/ui";
import { clientFields, clientInitial } from "@/lib/app-fields";
import { ORDER_STATUS_KEYS, debtBadges, orderTone, pickErrorMessages } from "@/lib/app-ui";
import { appMessages } from "@/lib/i18n/app-messages";
import { fillTemplate } from "@/lib/i18n/auth-messages";
import { formatMoney } from "@/lib/money";
import { getClient } from "@/server/clients/service";
import { parseId } from "@/server/domain/http";
import { canDo, requirePageAccess } from "@/server/domain/page-context";
import { ApiError } from "@/server/http";

export default async function ClientDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const access = await requirePageAccess("CLIENTS", "VIEW");
  const m = appMessages[access.locale];
  if (!access.allowed) return <ForbiddenNotice messages={m} />;

  const { ctx } = access;
  const { id } = await params;
  let view: Awaited<ReturnType<typeof getClient>>;
  try {
    view = await getClient(ctx.deps, ctx.companyId, parseId(id));
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) notFound();
    throw error;
  }

  const canEdit = await canDo(ctx, "CLIENTS", "EDIT");
  const { client, debt, orders } = view;
  const fields = clientFields(m);
  const errors = pickErrorMessages(m);

  return (
    <>
      <Link href="/clients" className="text-sm text-muted underline underline-offset-2 hover:text-ink">
        ← {m["common.back"]}
      </Link>

      <section className={CARD_CLASS} data-testid="client-detail">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold tracking-tight">{client.name}</h1>
            <p className="text-sm text-muted">
              {[client.legalName, client.tin, client.contactPerson, client.phone, client.email, client.address, client.city]
                .filter((part): part is string => part !== null)
                .join(" · ")}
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
              labels={{ save: m["common.save"], saving: m["common.saving"], cancel: m["common.cancel"] }}
              testId="edit-client"
            />
            <ArchiveButton
              endpoint={`/api/clients/${client.id}`}
              isActive={client.isActive}
              archiveLabel={m["common.archive"]}
              restoreLabel={m["common.restore"]}
              errors={errors}
              testId="client"
            />
          </div>
        ) : null}
      </section>

      <section aria-labelledby="history-title" className="space-y-3">
        <h2 id="history-title" className="text-xl font-semibold">
          {m["clients.history.title"]}
        </h2>
        {orders.items.length === 0 ? (
          <p data-testid="history-empty" className="rounded-2xl border border-dashed border-line bg-surface p-6 text-sm text-muted">
            {m["clients.history.empty"]}
          </p>
        ) : (
          <ul className="space-y-3">
            {orders.items.map((order) => (
              <li key={order.id} data-testid="order-row" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface p-4">
                <div>
                  <p className="font-semibold">{order.number}</p>
                  <p className="text-sm text-muted">
                    {order.originCity} → {order.destinationCity} · {order.plannedPickupAt.toISOString().slice(0, 10)}
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <span className="text-sm font-medium">{formatMoney(order.priceMinor, order.currency, ctx.locale)}</span>
                  <Badge tone={orderTone(order.status)}>{m[ORDER_STATUS_KEYS[order.status]]}</Badge>
                </div>
              </li>
            ))}
          </ul>
        )}
        {orders.total > orders.items.length ? (
          <p className="text-sm text-muted">{fillTemplate(m["clients.history.more"], { shown: orders.items.length, total: orders.total })}</p>
        ) : null}
      </section>
    </>
  );
}