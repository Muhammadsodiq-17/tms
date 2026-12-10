import { InvoiceStatus } from "@prisma/client";
import Link from "next/link";
import { Badge, CARD_CLASS, CardList, EmptyState, ForbiddenNotice, NoResults, PageHeader, SELECT_CLASS } from "@/components/app/ui";
import { appMessages } from "@/lib/i18n/app-messages";
import { fillTemplate } from "@/lib/i18n/auth-messages";
import { financeMessages, type FinanceMessageKey } from "@/lib/i18n/finance-messages";
import { formatAmount, invoiceTone } from "@/lib/finance-ui";
import { minorToJson } from "@/lib/money";
import { canDo, requirePageAccess } from "@/server/domain/page-context";
import type { PageParams } from "@/server/domain/params";
import { getFinanceDeps } from "@/server/finance/deps";
import { parseInvoiceListParams } from "@/server/invoices/schema";
import { isOverdue, listInvoices } from "@/server/invoices/service";

const day = (date: Date): string => date.toISOString().slice(0, 10);

/** Empty form fields count as not given; a bad value falls back to the unfiltered list instead of an error page. */
function searchFrom(params: PageParams): URLSearchParams {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    const first = Array.isArray(value) ? value[0] : value;
    if (first !== undefined && first !== "") search.set(key, first);
  }
  return search;
}

export default async function InvoicesPage({ searchParams }: { searchParams: Promise<PageParams> }) {
  const access = await requirePageAccess("FINANCE", "VIEW");
  const m = appMessages[access.locale];
  const f = financeMessages[access.locale];
  // Drivers never see finance data, whatever the matrix says.
  if (!access.allowed || access.ctx.role === "DRIVER") return <ForbiddenNotice messages={m} />;

  const { ctx, locale } = access;
  const deps = getFinanceDeps();
  const now = deps.now();
  const search = searchFrom(await searchParams);
  let query = parseInvoiceListParams(new URLSearchParams(), now);
  try {
    query = parseInvoiceListParams(search, now);
  } catch {
    // keep the default query
  }
  const [page, clients, canEdit] = await Promise.all([
    listInvoices(deps, ctx.companyId, query),
    deps.clients.list(ctx.companyId, { q: null, status: "all", limit: 100, offset: 0 }),
    canDo(ctx, "FINANCE", "EDIT"),
  ]);
  const filtered = query.q !== null || query.status !== null || query.clientId !== null || query.overdueOnly;
  const money = (amount: bigint, currency: Parameters<typeof formatAmount>[1]): string => formatAmount(minorToJson(amount), currency, locale);
  const addLink = canEdit ? (
    <Link href="/invoices/new" data-testid="invoices-add" className="h-11 rounded-lg bg-accent px-5 py-2.5 font-semibold text-accent-ink">
      {f["invoices.add"]}
    </Link>
  ) : undefined;

  if (page.total === 0 && !filtered) {
    return (
      <EmptyState title={f["invoices.empty.title"]} text={f["invoices.empty.text"]}>
        {addLink}
      </EmptyState>
    );
  }

  return (
    <>
      <PageHeader title={f["invoices.title"]} total={page.total} messages={m} action={addLink} />

      <form method="get" action="/invoices" role="search" data-testid="invoices-filter" className="flex flex-wrap items-end gap-3 rounded-2xl border border-line bg-surface p-4">
        <label className="flex min-w-48 flex-1 flex-col gap-1 text-sm">
          <span className="font-medium">{m["common.search"]}</span>
          <input name="q" defaultValue={query.q ?? ""} placeholder={f["invoices.search.placeholder"]} data-testid="invoices-q" className={SELECT_CLASS} />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">{f["invoices.filter.status"]}</span>
          <select name="status" defaultValue={query.status ?? ""} data-testid="invoices-status" className={SELECT_CLASS}>
            <option value="">{f["invoices.filter.allStatuses"]}</option>
            {Object.values(InvoiceStatus).map((status) => (
              <option key={status} value={status}>
                {f[`invoices.status.${status}` as FinanceMessageKey]}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">{f["invoices.filter.client"]}</span>
          <select name="clientId" defaultValue={query.clientId ?? ""} data-testid="invoices-client" className={SELECT_CLASS}>
            <option value="">{f["invoices.filter.allClients"]}</option>
            {clients.items.map((client) => (
              <option key={client.id} value={client.id}>
                {client.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex h-10 items-center gap-2 text-sm">
          <input type="checkbox" name="overdue" value="true" defaultChecked={query.overdueOnly} data-testid="invoices-overdue" />
          {f["invoices.filter.overdue"]}
        </label>
        <button type="submit" className="h-10 rounded-lg bg-accent px-4 text-sm font-semibold text-accent-ink">
          {m["common.apply"]}
        </button>
        <Link href="/invoices" className="flex h-10 items-center px-2 text-sm text-muted underline underline-offset-2">
          {m["common.reset"]}
        </Link>
      </form>

      {page.items.length === 0 ? (
        <NoResults messages={m} resetHref="/invoices" />
      ) : (
        <CardList>
          {page.items.map((invoice) => {
            const overdue = isOverdue(invoice, now);
            const balance = invoice.status === "VOID" ? 0n : invoice.totalMinor > invoice.paidMinor ? invoice.totalMinor - invoice.paidMinor : 0n;
            return (
              <li key={invoice.id} data-testid="invoice-card" className={CARD_CLASS}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <Link href={`/invoices/${invoice.id}`} data-testid="invoice-link" className="truncate text-lg font-bold underline-offset-2 hover:underline">
                      {invoice.number}
                    </Link>
                    <p className="truncate text-sm text-muted">{invoice.clientName}</p>
                  </div>
                  <div className="flex flex-col items-end gap-1">
                    <Badge tone={invoiceTone(invoice.status, false)} testId="invoice-status">
                      {f[`invoices.status.${invoice.status}` as FinanceMessageKey]}
                    </Badge>
                    {overdue ? (
                      <Badge tone="danger" testId="invoice-overdue">
                        {f["invoices.overdue"]}
                      </Badge>
                    ) : null}
                  </div>
                </div>
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted">
                  <span>{fillTemplate(f["invoices.issuedOn"], { date: day(invoice.issueDate) })}</span>
                  {invoice.dueDate === null ? null : <span>{fillTemplate(f["invoices.dueOn"], { date: day(invoice.dueDate) })}</span>}
                </div>
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="text-lg font-semibold" data-testid="invoice-total">
                    {money(invoice.totalMinor, invoice.currency)}
                  </span>
                  <span className="text-sm" data-testid="invoice-balance">
                    {fillTemplate(f["invoices.balance"], { amount: money(balance, invoice.currency) })}
                  </span>
                </div>
              </li>
            );
          })}
        </CardList>
      )}
    </>
  );
}