import Link from "next/link";
import { Badge, CARD_CLASS, CardList, EmptyState, ForbiddenNotice, NoResults, PageHeader, SELECT_CLASS } from "@/components/app/ui";
import { appMessages } from "@/lib/i18n/app-messages";
import { fillTemplate } from "@/lib/i18n/auth-messages";
import { financeMessages, type FinanceMessageKey } from "@/lib/i18n/finance-messages";
import { formatAmount } from "@/lib/finance-ui";
import { minorToJson } from "@/lib/money";
import { requirePageAccess } from "@/server/domain/page-context";
import type { PageParams } from "@/server/domain/params";
import { getFinanceDeps } from "@/server/finance/deps";
import { parsePaymentListParams, parsePaymentTotalsParams } from "@/server/payments/schema";
import { listPayments, paymentTotals } from "@/server/payments/service";

const day = (date: Date): string => date.toISOString().slice(0, 10);

/** Empty form fields count as not given. */
function searchFrom(params: PageParams): URLSearchParams {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    const first = Array.isArray(value) ? value[0] : value;
    if (first !== undefined && first !== "") search.set(key, first);
  }
  return search;
}

export default async function PaymentsPage({ searchParams }: { searchParams: Promise<PageParams> }) {
  const access = await requirePageAccess("FINANCE", "VIEW");
  const m = appMessages[access.locale];
  const f = financeMessages[access.locale];
  // Drivers never see finance data, whatever the matrix says.
  if (!access.allowed || access.ctx.role === "DRIVER") return <ForbiddenNotice messages={m} />;

  const { ctx, locale } = access;
  const deps = getFinanceDeps();
  const now = deps.now();
  const search = searchFrom(await searchParams);

  // A bad filter falls back to the default view instead of an error page.
  let listQuery = parsePaymentListParams(new URLSearchParams());
  try {
    listQuery = parsePaymentListParams(search);
  } catch {
    // keep the default
  }
  let totalsQuery = parsePaymentTotalsParams(new URLSearchParams(), now);
  try {
    totalsQuery = parsePaymentTotalsParams(search, now);
  } catch {
    // keep the current month
  }

  const [page, totals, clients] = await Promise.all([
    listPayments(deps, ctx.companyId, listQuery),
    paymentTotals(deps, ctx.companyId, totalsQuery),
    deps.clients.list(ctx.companyId, { q: null, status: "all", limit: 100, offset: 0 }),
  ]);
  const filtered = search.size > 0;
  const money = (amount: bigint, currency: Parameters<typeof formatAmount>[1]): string => formatAmount(minorToJson(amount), currency, locale);

  if (page.total === 0 && !filtered && totals.rows.length === 0) {
    return <EmptyState title={f["payments.empty.title"]} text={f["payments.empty.text"]} />;
  }

  return (
    <>
      <PageHeader title={f["payments.title"]} total={page.total} messages={m} />

      <form method="get" action="/payments" role="search" data-testid="payments-filter" className="flex flex-wrap items-end gap-3 rounded-2xl border border-line bg-surface p-4">
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">{f["payments.filter.from"]}</span>
          <input type="date" name="from" defaultValue={search.get("from") ?? ""} data-testid="payments-from" className={SELECT_CLASS} />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">{f["payments.filter.to"]}</span>
          <input type="date" name="to" defaultValue={search.get("to") ?? ""} data-testid="payments-to" className={SELECT_CLASS} />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">{f["invoices.filter.client"]}</span>
          <select name="clientId" defaultValue={search.get("clientId") ?? ""} data-testid="payments-client" className={SELECT_CLASS}>
            <option value="">{f["invoices.filter.allClients"]}</option>
            {clients.items.map((client) => (
              <option key={client.id} value={client.id}>
                {client.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex h-10 items-center gap-2 text-sm">
          <input type="checkbox" name="includeVoided" value="true" defaultChecked={listQuery.includeVoided} data-testid="payments-voided" />
          {f["payments.filter.includeVoided"]}
        </label>
        <button type="submit" className="h-10 rounded-lg bg-accent px-4 text-sm font-semibold text-accent-ink">
          {m["common.apply"]}
        </button>
        <Link href="/payments" className="flex h-10 items-center px-2 text-sm text-muted underline underline-offset-2">
          {m["common.reset"]}
        </Link>
      </form>

      <section data-testid="payments-summary" className={CARD_CLASS}>
        <div>
          <h2 className="text-lg font-semibold">{f["payments.summary.title"]}</h2>
          <p className="text-sm text-muted" data-testid="payments-period">
            {day(totalsQuery.from)} — {day(totalsQuery.to)}
          </p>
        </div>
        {totals.rows.length === 0 ? (
          <p className="text-sm text-muted" data-testid="payments-summary-empty">
            {f["payments.summary.empty"]}
          </p>
        ) : (
          <>
            <div>
              <h3 className="mb-2 text-sm font-semibold">{f["payments.summary.byCurrency"]}</h3>
              <ul className="grid gap-3 md:grid-cols-2">
                {totals.byCurrency.map((block) => (
                  <li key={block.currency} data-testid="payments-currency-block" data-currency={block.currency} className="rounded-xl border border-line p-3 text-sm">
                    <p className="font-semibold">{block.currency}</p>
                    <p>
                      {f["payments.summary.received"]}: <span data-testid="payments-received">{money(block.receivedMinor, block.currency)}</span>
                    </p>
                    <p>
                      {f["payments.summary.pending"]}: <span data-testid="payments-pending">{money(block.pendingMinor, block.currency)}</span>
                    </p>
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-xs text-muted">{f["payments.summary.note"]}</p>
            </div>
            <ul className="flex flex-col divide-y divide-line">
              {totals.rows.map((row) => (
                <li key={`${row.clientId}-${row.currency}`} data-testid="payments-row" className="flex flex-wrap items-baseline justify-between gap-2 py-2 text-sm">
                  <span className="min-w-0 flex-1 font-medium">{row.clientName}</span>
                  <span>
                    {f["payments.summary.received"]}: {money(row.receivedMinor, row.currency)}
                  </span>
                  <span className="text-muted">
                    {f["payments.summary.pending"]}: {money(row.pendingMinor, row.currency)}
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      {page.items.length === 0 ? (
        <NoResults messages={m} resetHref="/payments" />
      ) : (
        <CardList>
          {page.items.map((payment) => (
            <li key={payment.id} data-testid="payment-card" className={CARD_CLASS}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <Link href={`/invoices/${payment.invoiceId}`} data-testid="payment-invoice-link" className="truncate text-lg font-bold underline-offset-2 hover:underline">
                    {fillTemplate(f["payments.list.invoice"], { number: payment.invoiceNumber })}
                  </Link>
                  <p className="truncate text-sm text-muted">{payment.clientName}</p>
                </div>
                {payment.voidedAt === null ? null : (
                  <Badge tone="danger" testId="payment-voided">
                    {f["payments.list.voided"]}
                  </Badge>
                )}
              </div>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className={payment.voidedAt === null ? "text-lg font-semibold" : "text-lg font-semibold text-muted line-through"} data-testid="payment-amount">
                  {money(payment.appliedMinor, payment.currency)}
                </span>
                <span className="text-sm text-muted">
                  {f[`payments.method.${payment.method}` as FinanceMessageKey]} · {day(payment.paidAt)}
                  {payment.reference === null ? "" : ` · ${payment.reference}`}
                </span>
              </div>
            </li>
          ))}
        </CardList>
      )}
    </>
  );
}