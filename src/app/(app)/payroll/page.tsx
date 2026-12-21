import Link from "next/link";
import { DriverPaySettings } from "@/components/app/driver-pay-settings";
import { DeleteExpenseButton } from "@/components/app/expense-form";
import { PayButton, PayrollEditForm, PayrollForm, type PayrollLabels } from "@/components/app/payroll-form";
import { Badge, CARD_CLASS, CardList, EmptyState, ForbiddenNotice, NoResults, PageHeader, UpgradeNotice } from "@/components/app/ui";
import { buildListHref, pickErrorMessages } from "@/lib/app-ui";
import { minorToInput } from "@/lib/calculator-ui";
import { appMessages } from "@/lib/i18n/app-messages";
import { formatMoney } from "@/lib/money";
import { canDo, requirePageAccess } from "@/server/domain/page-context";
import type { PageParams } from "@/server/domain/params";
import { getPayrollDeps } from "@/server/payroll/deps";
import { payrollDayOf } from "@/server/payroll/period";
import { parsePayrollListParams } from "@/server/payroll/schema";
import { getPlanUsage } from "@/server/plans/limits";

const ERROR_CODES = [
  "PERIOD_OVERLAP", "PAYROLL_PAID", "NEGATIVE_NET_PAY", "AMOUNT_TOO_LARGE", "CONCURRENT_UPDATE",
  "DRIVER_NOT_FOUND", "INVALID_AMOUNT", "INVALID_RANGE",
];
const SELECT = "w-full rounded-lg border border-line bg-surface px-3 py-2 text-ink";

function parseQuery(raw: PageParams) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === "string") params.set(key, value);
  }
  try {
    return parsePayrollListParams(params);
  } catch {
    return parsePayrollListParams(new URLSearchParams());
  }
}

export default async function PayrollPage({ searchParams }: { searchParams: Promise<PageParams> }) {
  const access = await requirePageAccess("FINANCE", "VIEW");
  const m = appMessages[access.locale];
  if (!access.allowed) return <ForbiddenNotice messages={m} />;

  const { ctx } = access;
  const locale = ctx.locale;
  const query = parseQuery(await searchParams);
  const deps = getPayrollDeps();
  const [page, drivers, canEdit, canDelete, usage] = await Promise.all([
    deps.payroll.list(ctx.companyId, query),
    deps.payroll.listDrivers(ctx.companyId),
    canDo(ctx, "FINANCE", "EDIT"),
    canDo(ctx, "FINANCE", "DELETE"),
    getPlanUsage(ctx.deps.plans, ctx.companyId, ctx.deps.now()).catch(() => null),
  ]);

  const writable = usage?.status !== "EXPIRED";
  const errors = pickErrorMessages(m);
  const allText = m as Readonly<Record<string, string | undefined>>;
  const errorText = Object.fromEntries(ERROR_CODES.map((code) => [code, allText[`apiError.${code}`]]));
  const labels: PayrollLabels = {
    add: m["payroll.add"],
    driver: m["payroll.driver"],
    from: m["payroll.from"],
    to: m["payroll.to"],
    base: m["payroll.base"],
    perTrip: m["payroll.perTrip"],
    deductions: m["payroll.deductions"],
    notes: m["payroll.notes"],
    defaultHint: m["payroll.defaultHint"],
    trips: m["payroll.trips"],
    net: m["payroll.net"],
    preview: m["payroll.preview"],
    save: m["payroll.save"],
    cancel: m["common.cancel"],
    edit: m["payroll.edit"],
    recount: m["payroll.recount"],
    pay: m["payroll.pay"],
    payAsk: m["payroll.pay.ask"],
    confirm: m["payroll.confirm"],
    failed: m["payroll.failed"],
    noDrivers: m["payroll.noDrivers"],
    overlap: m["apiError.PERIOD_OVERLAP"],
    invalidAmount: m["apiError.INVALID_AMOUNT"],
  };

  // minorToInput(1) shows how many fraction digits the currency has.
  const decimalsOf = (currency: Parameters<typeof minorToInput>[1]): number =>
    minorToInput(BigInt(1), currency).split(/[.,]/)[1]?.length ?? 0;
  const today = payrollDayOf(ctx.deps.now());

  const addForm =
    canEdit && writable ? (
      <PayrollForm
        drivers={drivers.map((driver) => ({
          id: driver.id,
          name: driver.fullName,
          currency: driver.payCurrency,
          decimals: decimalsOf(driver.payCurrency),
          base: minorToInput(driver.defaultBasePayMinor, driver.payCurrency),
          perTrip: minorToInput(driver.defaultPerTripPayMinor, driver.payCurrency),
        }))}
        locale={locale}
        labels={labels}
        errorText={errorText}
        initialFrom={`${today.slice(0, 8)}01`}
        initialTo={today}
      />
    ) : null;

  const settings = (
    <DriverPaySettings
      drivers={drivers.map((driver) => ({
        id: driver.id,
        name: driver.fullName,
        currency: driver.payCurrency,
        baseMinor: driver.defaultBasePayMinor.toString(),
        perTripMinor: driver.defaultPerTripPayMinor.toString(),
        base: minorToInput(driver.defaultBasePayMinor, driver.payCurrency),
        perTrip: minorToInput(driver.defaultPerTripPayMinor, driver.payCurrency),
      }))}
      editable={canEdit && writable}
      locale={locale}
      labels={{
        title: m["payroll.paySettings.title"],
        hint: m["payroll.paySettings.hint"],
        currency: m["payroll.paySettings.currency"],
        base: m["payroll.base"],
        perTrip: m["payroll.perTrip"],
        edit: m["payroll.edit"],
        save: m["payroll.save"],
        cancel: m["common.cancel"],
        failed: m["payroll.failed"],
        invalidAmount: m["apiError.INVALID_AMOUNT"],
      }}
      errorText={errorText}
    />
  );

  const filtered = query.driverId !== null || query.status !== "all";
  if (page.total === 0 && !filtered) {
    return (
      <EmptyState title={m["payroll.empty.title"]} text={m["payroll.empty.text"]}>
        {addForm}
        {settings}
      </EmptyState>
    );
  }

  const hrefFor = (offset: number): string =>
    buildListHref("/payroll", {
      driverId: query.driverId,
      status: query.status === "all" ? null : query.status,
      offset: offset === 0 ? null : String(offset),
    });
  const hasPrev = query.offset > 0;
  const hasNext = query.offset + query.limit < page.total;

  return (
    <>
      <PageHeader title={m["payroll.title"]} total={page.total} messages={m} action={addForm} />
      {writable ? null : <UpgradeNotice messages={m} text={m["plan.expired"]} />}

      {settings}

      <form action="/payroll" className="grid gap-2 sm:grid-cols-3">
        <select name="driverId" aria-label={m["payroll.driver"]} defaultValue={query.driverId ?? ""} className={SELECT}>
          <option value="">{m["payroll.allDrivers"]}</option>
          {drivers.map((driver) => (
            <option key={driver.id} value={driver.id}>
              {driver.fullName}
            </option>
          ))}
        </select>
        <select name="status" aria-label={m["payroll.status"]} defaultValue={query.status} className={SELECT}>
          <option value="all">{m["payroll.status.all"]}</option>
          <option value="unpaid">{m["payroll.status.unpaid"]}</option>
          <option value="paid">{m["payroll.status.paid"]}</option>
        </select>
        <button type="submit" className="rounded-lg border border-line bg-surface px-4 py-2 font-semibold text-ink">
          {m["payroll.filter"]}
        </button>
      </form>

      {page.items.length === 0 ? (
        <NoResults messages={m} resetHref="/payroll" />
      ) : (
        <CardList>
          {page.items.map((entry) => {
            const money = (value: bigint): string => formatMoney(value, entry.currency, locale);
            const unpaid = entry.paidAt === null;
            const endpoint = `/api/payroll/${entry.id}`;
            return (
              <li key={entry.id} data-testid="payroll-card" className={CARD_CLASS}>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-xl font-bold">{entry.driverName}</p>
                    <p className="text-sm text-muted">
                      {payrollDayOf(entry.periodStart)} – {payrollDayOf(entry.periodEnd)}
                    </p>
                  </div>
                  <Badge tone={unpaid ? "warning" : "muted"}>
                    {unpaid ? m["payroll.status.unpaid"] : m["payroll.status.paid"]}
                  </Badge>
                </div>
                <p className="text-lg font-bold">
                  {m["payroll.net"]}: {money(entry.netPayMinor)}
                </p>
                <p className="text-sm">
                  {m["payroll.base"]}: {money(entry.basePayMinor)} · {m["payroll.trips"]}: {entry.tripCount} ×{" "}
                  {money(entry.perTripPayMinor)} · {m["payroll.deductions"]}: {money(entry.deductionsMinor)}
                </p>
                {entry.notes === null ? null : <p className="text-sm text-muted">{entry.notes}</p>}
                {unpaid && writable && (canEdit || canDelete) ? (
                  <div className="flex flex-wrap items-start gap-4">
                    {canEdit ? (
                      <>
                        <PayrollEditForm
                          endpoint={endpoint}
                          initial={{
                            base: minorToInput(entry.basePayMinor, entry.currency),
                            perTrip: minorToInput(entry.perTripPayMinor, entry.currency),
                            deductions: minorToInput(entry.deductionsMinor, entry.currency),
                            notes: entry.notes ?? "",
                          }}
                          decimals={decimalsOf(entry.currency)}
                          labels={labels}
                          errorText={errorText}
                          testId={`edit-payroll-${entry.id}`}
                        />
                        <PayButton endpoint={`${endpoint}/pay`} labels={labels} errorText={errorText} testId={`pay-payroll-${entry.id}`} />
                      </>
                    ) : null}
                    {canDelete ? (
                      <DeleteExpenseButton
                        endpoint={endpoint}
                        errors={errors}
                        labels={{ delete: m["payroll.delete"], ask: m["payroll.delete.ask"], cancel: m["common.cancel"] }}
                        testId={`delete-payroll-${entry.id}`}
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
              {m["payroll.prev"]}
            </Link>
          ) : (
            <span />
          )}
          {hasNext ? (
            <Link href={hrefFor(query.offset + query.limit)} className="font-semibold underline underline-offset-2">
              {m["payroll.next"]}
            </Link>
          ) : null}
        </nav>
      ) : null}
    </>
  );
}