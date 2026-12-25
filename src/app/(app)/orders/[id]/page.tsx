import { DocumentType } from "@prisma/client";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AssignPanel } from "@/components/app/assign-panel";
import { StatusActions } from "@/components/app/status-actions";
import { Badge, CARD_CLASS, ForbiddenNotice } from "@/components/app/ui";
import { ORDER_STATUS_KEYS, localizedName, orderTone, pickErrorMessages } from "@/lib/app-ui";
import { appMessages } from "@/lib/i18n/app-messages";
import { fillTemplate } from "@/lib/i18n/auth-messages";
import { complianceMessages, pickErrorTexts } from "@/lib/i18n/compliance-messages";
import { documentMessages } from "@/lib/i18n/document-messages";
import { orderMessages } from "@/lib/i18n/order-messages";
import { formatMoney } from "@/lib/money";
import { eventText, pickByPrefix, statusActionsOf, withCurrent } from "@/lib/order-detail";
import { formatLocal } from "@/lib/order-ui";
import { parseId } from "@/server/domain/http";
import { ApiError } from "@/server/http";
import { listFree } from "@/server/orders/availability";
import { requireOrdersPage } from "@/server/orders/page-access";
import { getOrder } from "@/server/orders/service";

const LABEL = "text-xs font-medium uppercase tracking-wide text-muted";

export default async function OrderDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const access = await requireOrdersPage("ORDERS", "VIEW");
  const m = appMessages[access.locale];
  const o = orderMessages[access.locale];
  if (!access.allowed) return <ForbiddenNotice messages={m} />;

  const { deps, actor, locale } = access;
  const { id } = await params;

  let detail;
  try {
    detail = await getOrder(deps, actor, parseId(id));
  } catch (error) {
    if (error instanceof ApiError && (error.status === 404 || error.status === 400)) notFound();
    throw error;
  }

  const { view, events, next } = detail;
  const order = view.order;
  const isDriver = actor.role === "DRIVER";
  const canEdit = !isDriver && (await deps.engine.can(actor.companyId, actor.role, "ORDERS", "EDIT"));
  const canDocuments = !isDriver && (await deps.engine.can(actor.companyId, actor.role, "DOCUMENTS", "VIEW"));
  const assignable = canEdit && (order.status === "NEW" || order.status === "ASSIGNED");
  const free = assignable ? await listFree(deps, actor.companyId, { start: order.plannedPickupAt, end: order.plannedDeliveryAt }) : null;

  const statusLabel = (status: keyof typeof ORDER_STATUS_KEYS): string => m[ORDER_STATUS_KEYS[status]];
  const actions = statusActionsOf(next, o);
  const errors = { ...pickErrorMessages(m), ...pickErrorTexts(complianceMessages[locale], o) };
  const money = formatMoney(order.priceMinor, order.currency, locale);
  const history = [...events].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const unassigned = o["orders.unassigned"];

  return (
    <>
      <div>
        <Link href="/orders" className="text-sm text-muted underline underline-offset-2">
          &larr; {o["orders.title"]}
        </Link>
        <div className="mt-1 flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-bold tracking-tight" data-testid="order-number">
            {order.number}
          </h1>
          <Badge tone={orderTone(order.status)} testId="order-detail-status">
            {statusLabel(order.status)}
          </Badge>
          <Badge tone="muted">{o[`orders.tab.${order.type}`]}</Badge>
          {view.overdue === null ? null : (
            <Badge tone="danger" testId="order-detail-overdue">
              {view.overdue === "pickup" ? o["orders.overdue.pickup"] : o["orders.overdue.delivery"]}
            </Badge>
          )}
        </div>
        {order.status === "CANCELLED" ? (
          <p className="mt-2 text-sm text-muted" data-testid="order-cancelled">
            {fillTemplate(o["order.detail.cancelled"], { reason: order.cancelReason ?? "" })}
          </p>
        ) : null}
      </div>

      <section className={CARD_CLASS}>
        <dl className="grid gap-3 text-sm md:grid-cols-3">
          <div>
            <dt className={LABEL}>{o["order.field.client"]}</dt>
            <dd className="font-semibold" data-testid="order-client">
              {order.clientName}
            </dd>
          </div>
          <div>
            <dt className={LABEL}>{o["assign.vehicle"]}</dt>
            <dd className="font-semibold" data-testid="order-vehicle">
              {order.vehiclePlate ?? unassigned}
            </dd>
          </div>
          <div>
            <dt className={LABEL}>{o["assign.driver"]}</dt>
            <dd className="font-semibold" data-testid="order-driver">
              {order.driverName ?? unassigned}
            </dd>
          </div>
          <div>
            <dt className={LABEL}>{o["order.field.price"]}</dt>
            <dd className="font-semibold" data-testid="order-price">
              {money}
            </dd>
          </div>
          {order.cmrNumber === null ? null : (
            <div>
              <dt className={LABEL}>{o["order.field.cmr"]}</dt>
              <dd className="font-semibold">{order.cmrNumber}</dd>
            </div>
          )}
        </dl>
      </section>

      <section className={CARD_CLASS}>
        <h2 className="text-lg font-semibold">{o["order.detail.route"]}</h2>
        <p className="font-medium">
          {order.originCity}, {order.originCountry} &rarr; {order.destinationCity}, {order.destinationCountry}
        </p>
        <dl className="grid gap-3 text-sm md:grid-cols-2">
          {order.originAddress === null ? null : (
            <div>
              <dt className={LABEL}>{o["order.field.originAddress"]}</dt>
              <dd>{order.originAddress}</dd>
            </div>
          )}
          {order.destinationAddress === null ? null : (
            <div>
              <dt className={LABEL}>{o["order.field.destinationAddress"]}</dt>
              <dd>{order.destinationAddress}</dd>
            </div>
          )}
          {order.borderCrossing === null ? null : (
            <div>
              <dt className={LABEL}>{o["order.field.border"]}</dt>
              <dd>{order.borderCrossing}</dd>
            </div>
          )}
          {order.customsNotes === null ? null : (
            <div>
              <dt className={LABEL}>{o["order.field.customs"]}</dt>
              <dd>{order.customsNotes}</dd>
            </div>
          )}
        </dl>
      </section>

      <section className={CARD_CLASS}>
        <h2 className="text-lg font-semibold">{o["order.detail.cargo"]}</h2>
        <dl className="grid gap-3 text-sm md:grid-cols-3">
          <div>
            <dt className={LABEL}>{o["order.field.category"]}</dt>
            <dd className="font-semibold">
              {localizedName({ name: order.categoryName, nameRu: order.categoryNameRu, nameEn: order.categoryNameEn }, locale)}
            </dd>
          </div>
          <div>
            <dt className={LABEL}>{o["order.field.weight"]}</dt>
            <dd className="font-semibold">{order.weightKg}</dd>
          </div>
          {order.volumeM3 === null ? null : (
            <div>
              <dt className={LABEL}>{o["order.field.volume"]}</dt>
              <dd className="font-semibold">{order.volumeM3}</dd>
            </div>
          )}
        </dl>
        <p className="text-sm">{order.cargoDescription}</p>
        {order.notes === null || order.notes === "" ? null : (
          <p className="text-sm">
            <span className="font-medium">{o["order.field.notes"]}: </span>
            {order.notes}
          </p>
        )}
      </section>

      <section className={CARD_CLASS}>
        <h2 className="text-lg font-semibold">{o["order.detail.schedule"]}</h2>
        <dl className="grid gap-3 text-sm md:grid-cols-2">
          <div>
            <dt className={LABEL}>{o["order.field.pickup"]}</dt>
            <dd className="font-semibold">{formatLocal(order.plannedPickupAt)}</dd>
          </div>
          <div>
            <dt className={LABEL}>{o["order.field.delivery"]}</dt>
            <dd className="font-semibold">{formatLocal(order.plannedDeliveryAt)}</dd>
          </div>
          {order.actualPickupAt === null ? null : (
            <div>
              <dt className={LABEL}>{o["order.detail.actualPickup"]}</dt>
              <dd className="font-semibold">{formatLocal(order.actualPickupAt)}</dd>
            </div>
          )}
          {order.actualDeliveryAt === null ? null : (
            <div>
              <dt className={LABEL}>{o["order.detail.actualDelivery"]}</dt>
              <dd className="font-semibold">{formatLocal(order.actualDeliveryAt)}</dd>
            </div>
          )}
        </dl>
      </section>

      {actions.length > 0 && (isDriver || canEdit) ? (
        <StatusActions
          orderId={order.id}
          actions={actions}
          labels={{ reason: o["statusAction.reason"], confirmCancel: o["statusAction.confirmCancel"] }}
          errors={errors}
        />
      ) : null}

      {free === null ? null : (
        <section className="space-y-3">
          <h2 className="text-lg font-semibold">{o["assign.title"]}</h2>
          <AssignPanel
            orderId={order.id}
            vehicles={withCurrent(
              free.vehicles.map((vehicle) => ({ id: vehicle.id, label: vehicle.plate })),
              { id: order.vehicleId, label: order.vehiclePlate },
            )}
            drivers={withCurrent(
              free.drivers.map((driver) => ({ id: driver.id, label: driver.fullName })),
              { id: order.driverId, label: order.driverName },
            )}
            initial={{ vehicleId: order.vehicleId ?? "", driverId: order.driverId ?? "" }}
            suggested={false}
            labels={{
              vehicle: o["assign.vehicle"],
              driver: o["assign.driver"],
              choose: o["assign.choose"],
              confirm: o["assign.confirm"],
              confirming: o["assign.confirming"],
              reasons: o["assign.reasons"],
              suggestion: o["assign.suggestion"],
              noFree: o["assign.noFree"],
              conflict: o["assign.conflict"],
              resources: { vehicle: o["assign.resource.vehicle"], driver: o["assign.resource.driver"] },
            }}
            docTypes={pickByPrefix(documentMessages[locale] as Readonly<Record<string, string | undefined>>, "documents.type.", Object.values(DocumentType))}
            docIssues={{
              MISSING: o["docIssue.MISSING"],
              EXPIRED: o["docIssue.EXPIRED"],
              NO_EXPIRY: o["docIssue.NO_EXPIRY"],
              EXPIRES_BEFORE_TRIP_END: o["docIssue.EXPIRES_BEFORE_TRIP_END"],
              EXPIRING_SOON: o["docIssue.EXPIRING_SOON"],
            }}
            errors={errors}
          />
        </section>
      )}

      {canDocuments ? (
        <section className={CARD_CLASS}>
          <h2 className="text-lg font-semibold">{o["order.detail.documents"]}</h2>
          <div className="flex flex-wrap gap-3">
            {order.type === "INTERNATIONAL" ? (
              <a href={`/api/documents/cmr/${order.id}`} data-testid="order-cmr-pdf" className="h-11 rounded-lg border border-line px-5 py-2.5 text-sm font-semibold">
                {o["order.detail.cmrPdf"]}
              </a>
            ) : (
              <a href={`/api/documents/ttn/${order.id}`} data-testid="order-ttn-pdf" className="h-11 rounded-lg border border-line px-5 py-2.5 text-sm font-semibold">
                {o["order.detail.ttnPdf"]}
              </a>
            )}
          </div>
        </section>
      ) : null}

      <section className={CARD_CLASS}>
        <h2 className="text-lg font-semibold">{o["order.detail.timeline"]}</h2>
        <ol className="flex flex-col divide-y divide-line">
          {history.map((event) => (
            <li key={event.id} data-testid="order-event" className="flex flex-wrap items-baseline justify-between gap-2 py-2 text-sm">
              <span className="min-w-0 flex-1 font-medium">{eventText(event, o, statusLabel)}</span>
              <span className="text-muted">
                {formatLocal(event.createdAt)}
                {event.actorName === null ? "" : ` \u00b7 ${event.actorName}`}
              </span>
            </li>
          ))}
        </ol>
      </section>
    </>
  );
}