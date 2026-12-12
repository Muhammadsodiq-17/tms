import type { ExpenseCategory } from "@prisma/client";
import Link from "next/link";
import {
  DeleteExpenseButton,
  ExpenseForm,
  type ExpenseFormValues,
  type SelectOption,
} from "@/components/app/expense-form";
import {
  Badge,
  CARD_CLASS,
  CardList,
  EmptyState,
  ForbiddenNotice,
  NoResults,
  PageHeader,
  SELECT_CLASS,
} from "@/components/app/ui";
import { buildListHref, pickErrorMessages } from "@/lib/app-ui";
import { appMessages, type AppMessageKey } from "@/lib/i18n/app-messages";
import { fillTemplate } from "@/lib/i18n/auth-messages";
import { CURRENCIES, CURRENCY_MINOR_DIGITS, formatMoney, type CurrencyCode } from "@/lib/money";
import { formatPlate } from "@/lib/plate";
import { canDo, requirePageAccess } from "@/server/domain/page-context";
import type { PageParams } from "@/server/domain/params";
import { getExpensesDeps } from "@/server/expenses/deps";
import { EXPENSE_CATEGORIES, type ExpenseListQuery, type ExpenseSource, type SourceFilter } from "@/server/expenses/ports";
import { parseExpenseListParams } from "@/server/expenses/schema";
import { listExpenses } from "@/server/expenses/service";
import { getPlanUsage } from "@/server/plans/limits";

const CATEGORY_KEYS = {
  FUEL: "expenses.category.FUEL",
  TOLL: "expenses.category.TOLL",
  REPAIR: "expenses.category.REPAIR",
  SALARY: "expenses.category.SALARY",
  CUSTOMS: "expenses.category.CUSTOMS",
  OTHER: "expenses.category.OTHER",
} as const satisfies Readonly<Record<ExpenseCategory, AppMessageKey>>;

const SOURCE_KEYS = {
  FUEL: "expenses.source.FUEL",
  MAINTENANCE: "expenses.source.MAINTENANCE",
} as const satisfies Readonly<Record<ExpenseSource, AppMessageKey>>;

const SOURCE_FILTER_KEYS = {
  all: "expenses.filter.source.all",
  manual: "expenses.filter.source.manual",
  linked: "expenses.filter.source.linked",
} as const satisfies Readonly<Record<SourceFilter, AppMessageKey>>;

const SOURCE_FILTERS: readonly SourceFilter[] = ["all", "manual", "linked"];

/** Bad query-string values fall back to the defaults instead of breaking the page. */
function readQuery(params: PageParams): ExpenseListQuery {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    const first = Array.isArray(value) ? value[0] : value;
    if (typeof first === "string") search.set(key, first);
  }
  try {
    return parseExpenseListParams(search);
  } catch {
    return parseExpenseListParams(new URLSearchParams());
  }
}

/** Plain input text for the edit form: "1500" or "1500.50", with no grouping so parseMinor reads it back exactly. */
function amountInput(amountMinor: bigint, currency: CurrencyCode): string {
  const digits = CURRENCY_MINOR_DIGITS[currency];
  const text = amountMinor.toString().padStart(digits + 1, "0");
  const whole = text.slice(0, text.length - digits);
  const fraction = text.slice(text.length - digits);
  return /^0+$/.test(fraction) ? whole : `${whole}.${fraction}`;
}

/** An expense may point at an archived vehicle or driver that the picker no longer lists. */
function withCurrent(options: readonly SelectOption[], id: string | null, label: string | null): readonly SelectOption[] {
  if (id === null || options.some((option) => option.value === id)) return options;
  return [...options, { value: id, label: label ?? id }];
}

const dayOf = (date: Date): string => date.toISOString().slice(0, 10);

export default async function ExpensesPage({ searchParams }: { searchParams: Promise<PageParams> }) {
  const access = await requirePageAccess("FINANCE", "VIEW");
  const m = appMessages[access.locale];
  if (!access.allowed) return <ForbiddenNotice messages={m} />;

  const { ctx } = access;
  const locale = ctx.locale;
  const query = readQuery(await searchParams);
  const [result, vehiclePage, driverPage, canEdit, canDelete, usage] = await Promise.all([
    listExpenses(getExpensesDeps(), ctx.companyId, query),
    ctx.deps.vehicles.list(ctx.companyId, { q: null, status: "active", kindId: null, limit: 100, offset: 0 }),
    ctx.deps.drivers.list(ctx.companyId, { q: null, status: "active", limit: 100, offset: 0 }),
    canDo(ctx, "FINANCE", "EDIT"),
    canDo(ctx, "FINANCE", "DELETE"),
    getPlanUsage(ctx.deps.plans, ctx.companyId, ctx.deps.now()).catch(() => null),
  ]);

  const writable = usage?.status !== "EXPIRED";
  const errors = pickErrorMessages(m);
  const fromText = query.from === null ? "" : dayOf(query.from);
  const toText = query.to === null ? "" : dayOf(query.to);
  const filtered =
    query.q !== null ||
    query.category !== null ||
    query.currency !== null ||
    query.source !== "all" ||
    query.orderId !== null ||
    query.vehicleId !== null ||
    query.driverId !== null ||
    query.from !== null ||
    query.to !== null;

  const categories: SelectOption[] = EXPENSE_CATEGORIES.map((value) => ({ value, label: m[CATEGORY_KEYS[value]] }));
  const currencies: SelectOption[] = CURRENCIES.map((value) => ({ value, label: value }));
  const vehicleOptions: SelectOption[] = vehiclePage.items.map((vehicle) => ({ value: vehicle.id, label: formatPlate(vehicle.plate) }));
  const driverOptions: SelectOption[] = driverPage.items.map((driver) => ({ value: driver.id, label: driver.fullName }));
  const formLabels = {
    open: m["expenses.add"],
    category: m["expenses.field.category"],
    amount: m["expenses.field.amount"],
    currency: m["expenses.field.currency"],
    date: m["expenses.field.date"],
    description: m["expenses.field.description"],
    vehicle: m["expenses.field.vehicle"],
    driver: m["expenses.field.driver"],
    none: m["expenses.field.none"],
    save: m["common.save"],
    saving: m["common.saving"],
    cancel: m["common.cancel"],
  };

  const addInitial: ExpenseFormValues = {
    category: "OTHER",
    amount: "",
    currency: "UZS",
    incurredAt: dayOf(ctx.deps.now()),
    description: "",
    vehicleId: query.vehicleId ?? "",
    driverId: query.driverId ?? "",
  };

  const addForm =
    canEdit && writable ? (
      <ExpenseForm
        variant="primary"
        endpoint="/api/expenses"
        method="POST"
        initial={addInitial}
        orderId={query.orderId}
        categories={categories}
        currencies={currencies}
        vehicles={vehicleOptions}
        drivers={driverOptions}
        errors={errors}
        labels={formLabels}
        testId="add-expense"
      />
    ) : null;

  const linkHint =
    query.orderId !== null && addForm !== null ? (
      <p data-testid="link-to-order" className="text-sm text-muted">
        {m["expenses.linkToOrder"]}
      </p>
    ) : null;

  if (result.total === 0 && !filtered) {
    return (
      <EmptyState title={m["expenses.empty.title"]} text={m["expenses.empty.text"]}>
        {addForm}
      </EmptyState>
    );
  }

  const hrefFor = (offset: number): string =>
    buildListHref("/expenses", {
      q: query.q,
      category: query.category,
      currency: query.currency,
      source: query.source === "all" ? null : query.source,
      orderId: query.orderId,
      vehicleId: query.vehicleId,
      driverId: query.driverId,
      from: fromText === "" ? null : fromText,
      to: toText === "" ? null : toText,
      offset: offset === 0 ? null : String(offset),
    });
  const hasPrev = query.offset > 0;
  const hasNext = query.offset + query.limit < result.total;

  return (
    <>
      <PageHeader title={m["expenses.title"]} total={result.total} messages={m} action={addForm} />
      {linkHint}

      <form
        method="get"
        action="/expenses"
        role="search"
        data-testid="filter-bar"
        className="flex flex-wrap items-end gap-3 rounded-2xl border border-line bg-surface p-4"
      >
        {query.orderId === null ? null : <input type="hidden" name="orderId" value={query.orderId} />}
        {query.vehicleId === null ? null : <input type="hidden" name="vehicleId" value={query.vehicleId} />}
        {query.driverId === null ? null : <input type="hidden" name="driverId" value={query.driverId} />}
        <label className="flex min-w-48 flex-1 flex-col gap-1 text-sm">
          <span className="font-medium">{m["common.search"]}</span>
          <input name="q" defaultValue={query.q ?? ""} placeholder={m["expenses.search.placeholder"]} data-testid="filter-q" className={SELECT_CLASS} />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">{m["expenses.field.category"]}</span>
          <select name="category" defaultValue={query.category ?? ""} data-testid="filter-category" className={SELECT_CLASS}>
            <option value="">{m["expenses.filter.allCategories"]}</option>
            {categories.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">{m["expenses.field.currency"]}</span>
          <select name="currency" defaultValue={query.currency ?? ""} data-testid="filter-currency" className={SELECT_CLASS}>
            <option value="">{m["expenses.filter.allCurrencies"]}</option>
            {currencies.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">{m["expenses.filter.source"]}</span>
          <select name="source" defaultValue={query.source} data-testid="filter-source" className={SELECT_CLASS}>
            {SOURCE_FILTERS.map((value) => (
              <option key={value} value={value}>
                {m[SOURCE_FILTER_KEYS[value]]}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">{m["expenses.filter.from"]}</span>
          <input type="date" name="from" defaultValue={fromText} data-testid="filter-from" className={SELECT_CLASS} />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">{m["expenses.filter.to"]}</span>
          <input type="date" name="to" defaultValue={toText} data-testid="filter-to" className={SELECT_CLASS} />
        </label>
        <button type="submit" className="h-10 rounded-lg bg-accent px-4 text-sm font-semibold text-accent-ink hover:brightness-95">
          {m["common.apply"]}
        </button>
        <Link href="/expenses" className="flex h-10 items-center px-2 text-sm text-muted underline underline-offset-2 hover:text-ink">
          {m["common.reset"]}
        </Link>
      </form>

      {result.totals.length === 0 ? null : (
        <section data-testid="expense-totals" className="grid gap-4 md:grid-cols-2">
          {result.totals.map((entry) => (
            <div key={entry.currency} data-testid={`totals-${entry.currency}`} className={CARD_CLASS}>
              <p className="text-sm text-muted">{fillTemplate(m["expenses.totals"], { currency: entry.currency })}</p>
              <p className="text-2xl font-bold">{formatMoney(entry.totalMinor, entry.currency, locale)}</p>
              <div className="flex flex-wrap gap-2">
                {entry.byCategory.map((row) => (
                  <Badge key={row.category} tone="muted">
                    {m[CATEGORY_KEYS[row.category]]}: {formatMoney(row.totalMinor, entry.currency, locale)}
                  </Badge>
                ))}
              </div>
            </div>
          ))}
        </section>
      )}

      {result.items.length === 0 ? (
        <NoResults messages={m} resetHref="/expenses" />
      ) : (
        <CardList>
          {result.items.map((expense) => {
            const manual = expense.source === null;
            const showEdit = manual && canEdit && writable;
            const showDelete = manual && canDelete && writable;
            const initial: ExpenseFormValues = {
              category: expense.category,
              amount: amountInput(expense.amountMinor, expense.currency),
              currency: expense.currency,
              incurredAt: dayOf(expense.incurredAt),
              description: expense.description ?? "",
              vehicleId: expense.vehicleId ?? "",
              driverId: expense.driverId ?? "",
            };
            return (
              <li key={expense.id} data-testid="expense-card" data-source={expense.source ?? "manual"} className={CARD_CLASS}>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-2xl font-bold" data-testid="expense-amount">
                      {formatMoney(expense.amountMinor, expense.currency, locale)}
                    </p>
                    <p className="text-sm text-muted">{dayOf(expense.incurredAt)}</p>
                  </div>
                  <Badge tone="muted">{m[CATEGORY_KEYS[expense.category]]}</Badge>
                </div>
                {expense.description === null ? null : <p className="text-sm">{expense.description}</p>}
                <div className="flex flex-wrap gap-2">
                  {expense.source === null ? null : (
                    <Badge tone="warning" testId="expense-source">
                      {m[SOURCE_KEYS[expense.source]]}
                    </Badge>
                  )}
                  {expense.orderNumber === null ? null : <Badge tone="muted">{fillTemplate(m["expenses.order"], { number: expense.orderNumber })}</Badge>}
                  {expense.vehiclePlate === null ? null : <Badge tone="muted">{formatPlate(expense.vehiclePlate)}</Badge>}
                  {expense.driverName === null ? null : <Badge tone="muted">{expense.driverName}</Badge>}
                </div>
                {showEdit || showDelete ? (
                  <div className="flex flex-wrap items-start gap-4">
                    {showEdit ? (
                      <ExpenseForm
                        variant="link"
                        endpoint={`/api/expenses/${expense.id}`}
                        method="PATCH"
                        initial={initial}
                        orderId={null}
                        categories={categories}
                        currencies={currencies}
                        vehicles={withCurrent(
                          vehicleOptions,
                          expense.vehicleId,
                          expense.vehiclePlate === null ? null : formatPlate(expense.vehiclePlate),
                        )}
                        drivers={withCurrent(driverOptions, expense.driverId, expense.driverName)}
                        errors={errors}
                        labels={{ ...formLabels, open: m["common.edit"] }}
                        testId={`edit-expense-${expense.id}`}
                      />
                    ) : null}
                    {showDelete ? (
                      <DeleteExpenseButton
                        endpoint={`/api/expenses/${expense.id}`}
                        errors={errors}
                        labels={{ delete: m["expenses.delete"], ask: m["expenses.delete.ask"], cancel: m["common.cancel"] }}
                        testId={`delete-expense-${expense.id}`}
                      />
                    ) : null}
                  </div>
                ) : null}
              </li>
            );
          })}
        </CardList>
      )}

      {hasPrev || hasNext ? (
        <nav data-testid="pagination" className="flex items-center justify-between text-sm">
          {hasPrev ? (
            <Link href={hrefFor(Math.max(0, query.offset - query.limit))} className="font-semibold underline underline-offset-2">
              {m["expenses.prev"]}
            </Link>
          ) : (
            <span />
          )}
          {hasNext ? (
            <Link href={hrefFor(query.offset + query.limit)} className="font-semibold underline underline-offset-2">
              {m["expenses.next"]}
            </Link>
          ) : null}
        </nav>
      ) : null}
    </>
  );
}