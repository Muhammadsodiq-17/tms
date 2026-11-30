import Link from "next/link";
import { Badge, CARD_CLASS, CardList, EmptyState, ForbiddenNotice, NoResults, PageHeader, SELECT_CLASS } from "@/components/app/ui";
import { ORDER_STATUS_KEYS, buildListHref, orderTone } from "@/lib/app-ui";
import { appMessages } from "@/lib/i18n/app-messages";
import { fillTemplate } from "@/lib/i18n/auth-messages";
import { orderMessages } from "@/lib/i18n/order-messages";
import { formatMoney } from "@/lib/money";
import { formatLocal } from "@/lib/order-ui";
import type { PageParams } from "@/server/domain/params";
import { requireOrdersPage } from "@/server/orders/page-access";
import { defaultOrderQuery, parseOrderListParams } from "@/server/orders/schema";
import { listOrders } from "@/server/orders/service";
import { OrderStatus } from "@prisma/client";

function queryFrom(params: PageParams, now: Date) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    const first = Array.isArray(value) ? value[0] : value;
    if (first !== undefined) search.set(key, first);
  }
  try {
    return parseOrderListParams(search, now);
  } catch {
    return defaultOrderQuery(now);
  }
}

export default async function OrdersPage({ searchParams }: { searchParams: Promise<PageParams> }) {
  const access = await requireOrdersPage("ORDERS", "VIEW");
  const m = appMessages[access.locale];
  const o = orderMessages[access.locale];
  const tabLabels = { LOCAL: o["orders.tab.LOCAL"], INTERNATIONAL: o["orders.tab.INTERNATIONAL"] } as const;
  if (!access.allowed) return <ForbiddenNotice messages={m} />;

  const { deps, actor, locale } = access;
  const now = deps.now();
  const query = queryFrom(await searchParams, now);
  const type = query.type ?? "LOCAL";
  const page = await listOrders(deps, actor, { ...query, type });
  const canCreate = actor.role !== "DRIVER" && (await deps.engine.can(actor.companyId, actor.role, "ORDERS", "EDIT"));
  const filtered = query.q !== null || query.status !== null || query.overdue;
  const hrefFor = (tab: "LOCAL" | "INTERNATIONAL"): string =>
    buildListHref("/orders", { type: tab, q: query.q, status: query.status, overdue: query.overdue ? "1" : null });

  if (page.total === 0 && !filtered && type === "LOCAL") {
    const other = await listOrders(deps, actor, { ...query, type: "INTERNATIONAL", limit: 1 });
    if (other.total === 0) {
      return (
        <>
          <EmptyState title={o["orders.empty.title"]} text={o["orders.empty.text"]}>
            {canCreate ? (
              <div className="flex flex-wrap gap-3">
                <Link href="/orders/new" className="h-11 rounded-lg bg-accent px-5 py-2.5 font-semibold text-accent-ink">
                  {o["orders.add"]}
                </Link>
                <Link href="/orders/import" className="h-11 rounded-lg border border-line px-5 py-2.5 font-semibold">
                  {o["orders.import"]}
                </Link>
              </div>
            ) : null}
          </EmptyState>
        </>
      );
    }
  }

  return (
    <>
      <PageHeader
        title={o["orders.title"]}
        total={page.total}
        messages={m}
        action={
          canCreate ? (
            <Link href="/orders/import" data-testid="orders-import" className="h-11 rounded-lg border border-line px-5 py-2.5 font-semibold hover:border-ink">
              {o["orders.import"]}
            </Link>
          ) : undefined
        }
      />

      <nav aria-label={o["orders.tab.label"]} className="flex gap-2">
        {(["LOCAL", "INTERNATIONAL"] as const).map((tab) => (
          <Link
            key={tab}
            href={hrefFor(tab)}
            data-testid={`tab-${tab}`}
            aria-current={type === tab ? "page" : undefined}
            className={type === tab ? "rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-accent-ink" : "rounded-lg border border-line px-4 py-2 text-sm text-muted hover:text-ink"}
          >
            {o[`orders.tab.${tab}`]}
          </Link>
        ))}
      </nav>

      <form method="get" action="/orders" role="search" data-testid="orders-filter" className="flex flex-wrap items-end gap-3 rounded-2xl border border-line bg-surface p-4">
        <input type="hidden" name="type" value={type} />
        <label className="flex min-w-48 flex-1 flex-col gap-1 text-sm">
          <span className="font-medium">{m["common.search"]}</span>
          <input name="q" defaultValue={query.q ?? ""} placeholder={o["orders.search.placeholder"]} data-testid="orders-q" className={SELECT_CLASS} />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">{o["orders.filter.status"]}</span>
          <select name="status" defaultValue={query.status ?? ""} data-testid="orders-status" className={SELECT_CLASS}>
            <option value="">{o["orders.filter.allStatuses"]}</option>
            {Object.values(OrderStatus).map((status) => (
              <option key={status} value={status}>
                {m[ORDER_STATUS_KEYS[status]]}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2 pb-2 text-sm">
          <input type="checkbox" name="overdue" value="1" defaultChecked={query.overdue} />
          {o["orders.filter.overdue"]}
        </label>
        <button type="submit" className="h-10 rounded-lg bg-accent px-4 text-sm font-semibold text-accent-ink">
          {m["common.apply"]}
        </button>
        <Link href={buildListHref("/orders", { type })} className="flex h-10 items-center px-2 text-sm text-muted underline underline-offset-2">
          {m["common.reset"]}
        </Link>
      </form>

      {page.items.length === 0 ? (
        <NoResults messages={m} resetHref={buildListHref("/orders", { type })} />
      ) : (
        <CardList>
          {page.items.map(({ order, overdue }) => (
            <li key={order.id} data-testid="order-card" className={CARD_CLASS}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <Link href={`/orders/${order.id}`} data-testid="order-link" className="block text-lg font-bold hover:underline">
                    {order.number}
                  </Link>
                  <p className="truncate text-sm text-muted">{order.clientName}</p>
                </div>
                <Badge tone={orderTone(order.status)}>{m[ORDER_STATUS_KEYS[order.status]]}</Badge>
              </div>
              <p className="font-medium">
                {order.originCity} → {order.destinationCity}
              </p>
              <p className="text-sm text-muted">
                {formatLocal(order.plannedPickupAt)} · {formatMoney(order.priceMinor, order.currency, locale)}
              </p>
              <div className="flex flex-wrap gap-2">
                <Badge tone="muted">
                  {order.vehiclePlate === null ? o["orders.unassigned"] : `${order.vehiclePlate} · ${order.driverName ?? ""}`}
                </Badge>
                {overdue === null ? null : (
                  <Badge tone="danger" testId="overdue-badge">
                    {overdue === "pickup" ? o["orders.overdue.pickup"] : o["orders.overdue.delivery"]}
                  </Badge>
                )}
              </div>
            </li>
          ))}
        </CardList>
      )}

      {canCreate ? (
        <Link
          href="/orders/new"
          data-testid="orders-add"
          aria-label={o["orders.add"]}
          title={o["orders.add"]}
          className="fixed bottom-6 right-6 z-30 grid h-14 w-14 place-items-center rounded-full bg-accent text-3xl font-bold text-accent-ink shadow-lg hover:brightness-95"
        >
          <span aria-hidden="true">+</span>
        </Link>
      ) : null}
      <p className="sr-only">{fillTemplate(m["common.total"], { count: page.total })}</p>
    </>
  );
}