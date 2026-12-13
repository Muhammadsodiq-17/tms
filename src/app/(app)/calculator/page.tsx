import Link from "next/link";
import { ArchiveButton } from "@/components/app/archive-button";
import { EstimateForm } from "@/components/app/estimate-form";
import { DeleteExpenseButton, type SelectOption } from "@/components/app/expense-form";
import { RateCardForm, type RateCardFormValues } from "@/components/app/rate-card-form";
import {
  Badge,
  CARD_CLASS,
  CardList,
  EmptyState,
  FilterBar,
  ForbiddenNotice,
  NoResults,
  PageHeader,
  UpgradeNotice,
} from "@/components/app/ui";
import { buildListHref, localizedName, pickErrorMessages, type Messages } from "@/lib/app-ui";
import { minorToInput, pickLabels } from "@/lib/calculator-ui";
import { appMessages } from "@/lib/i18n/app-messages";
import { fillTemplate } from "@/lib/i18n/auth-messages";
import { CURRENCIES, formatMoney } from "@/lib/money";
import { getCalculatorDeps, getCargoCategoryLookup } from "@/server/calculator/deps";
import type { RateCardRecord } from "@/server/calculator/ports";
import { listRateCards } from "@/server/calculator/service";
import { canDo, requirePageAccess } from "@/server/domain/page-context";
import { listQueryFromParams, type PageParams } from "@/server/domain/params";
import { getPlanUsage } from "@/server/plans/limits";

const dayOf = (date: Date): string => date.toISOString().slice(0, 10);

/** A card may point at an archived client, category or kind that the picker no longer lists. */
function withCurrent(options: readonly SelectOption[], id: string | null, label: string | null): readonly SelectOption[] {
  if (id === null || options.some((option) => option.value === id)) return options;
  return [...options, { value: id, label: label ?? id }];
}

function windowText(m: Messages, card: RateCardRecord): string | null {
  if (card.validFrom !== null && card.validTo !== null) {
    return fillTemplate(m["calculator.card.window"], { from: dayOf(card.validFrom), to: dayOf(card.validTo) });
  }
  if (card.validFrom !== null) return fillTemplate(m["calculator.card.windowFrom"], { date: dayOf(card.validFrom) });
  if (card.validTo !== null) return fillTemplate(m["calculator.card.windowTo"], { date: dayOf(card.validTo) });
  return null;
}

export default async function CalculatorPage({ searchParams }: { searchParams: Promise<PageParams> }) {
  const access = await requirePageAccess("FINANCE", "VIEW");
  const m = appMessages[access.locale];
  if (!access.allowed) return <ForbiddenNotice messages={m} />;

  const { ctx } = access;
  const locale = ctx.locale;
  const query = listQueryFromParams(await searchParams);
  const [page, clientPage, kinds, categories, canEdit, canDelete, usage] = await Promise.all([
    listRateCards(getCalculatorDeps(), ctx.companyId, query),
    ctx.deps.clients.list(ctx.companyId, { q: null, status: "active", limit: 100, offset: 0 }),
    ctx.deps.vehicleKinds.list(ctx.companyId, "all"),
    getCargoCategoryLookup().list(ctx.companyId),
    canDo(ctx, "FINANCE", "EDIT"),
    canDo(ctx, "FINANCE", "DELETE"),
    getPlanUsage(ctx.deps.plans, ctx.companyId, ctx.deps.now()).catch(() => null),
  ]);

  const writable = usage?.status !== "EXPIRED";
  const errors = pickErrorMessages(m);
  const labels = pickLabels(m, ["calculator.", "common."]);
  const filtered = query.q !== null || query.status !== "active";

  const clientOptions: SelectOption[] = clientPage.items.map((client) => ({ value: client.id, label: client.name }));
  const kindOptions: SelectOption[] = kinds.filter((kind) => kind.isActive).map((kind) => ({ value: kind.id, label: localizedName(kind, locale) }));
  const categoryOptions: SelectOption[] = categories
    .filter((category) => category.isActive)
    .map((category) => ({ value: category.id, label: localizedName(category, locale) }));
  const currencyOptions: SelectOption[] = CURRENCIES.map((value) => ({ value, label: value }));
  const kindNames = new Map(kinds.map((kind) => [kind.id, localizedName(kind, locale)]));
  const categoryNames = new Map(categories.map((category) => [category.id, localizedName(category, locale)]));

  const addInitial: RateCardFormValues = {
    name: "",
    clientId: "",
    cargoCategoryId: "",
    vehicleKindId: "",
    originCountry: "UZ",
    originCity: "",
    destinationCountry: "UZ",
    destinationCity: "",
    currency: "UZS",
    basePrice: "",
    pricePerKm: "",
    pricePerKg: "",
    minPrice: "",
    validFrom: "",
    validTo: "",
  };

  const addForm =
    canEdit && writable ? (
      <RateCardForm
        variant="primary"
        endpoint="/api/calculator/rate-cards"
        method="POST"
        initial={addInitial}
        clients={clientOptions}
        categories={categoryOptions}
        kinds={kindOptions}
        currencies={currencyOptions}
        errors={errors}
        labels={labels}
        testId="add-rate-card"
      />
    ) : null;

  if (page.total === 0 && !filtered) {
    return (
      <EmptyState title={m["calculator.empty.title"]} text={m["calculator.empty.text"]}>
        {addForm}
      </EmptyState>
    );
  }

  const hrefFor = (offset: number): string =>
    buildListHref("/calculator", {
      q: query.q,
      status: query.status === "active" ? null : query.status,
      offset: offset === 0 ? null : String(offset),
    });
  const hasPrev = query.offset > 0;
  const hasNext = query.offset + query.limit < page.total;

  return (
    <>
      <PageHeader title={m["calculator.title"]} total={page.total} messages={m} action={addForm} />
      {writable ? null : <UpgradeNotice messages={m} text={m["plan.expired"]} />}

      <EstimateForm
        locale={locale}
        today={dayOf(ctx.deps.now())}
        clients={clientOptions}
        categories={categoryOptions}
        kinds={kindOptions}
        currencies={currencyOptions}
        errors={errors}
        labels={labels}
        testId="estimate"
      />

      <FilterBar action="/calculator" q={query.q} status={query.status} placeholder={m["calculator.search.placeholder"]} messages={m} />

      {page.items.length === 0 ? (
        <NoResults messages={m} resetHref="/calculator" />
      ) : (
        <CardList>
          {page.items.map((card) => {
            const prices = [
              card.basePriceMinor > 0n ? fillTemplate(m["calculator.card.base"], { amount: formatMoney(card.basePriceMinor, card.currency, locale) }) : null,
              card.pricePerKmMinor > 0n ? fillTemplate(m["calculator.card.perKm"], { amount: formatMoney(card.pricePerKmMinor, card.currency, locale) }) : null,
              card.pricePerKgMinor > 0n ? fillTemplate(m["calculator.card.perKg"], { amount: formatMoney(card.pricePerKgMinor, card.currency, locale) }) : null,
              card.minPriceMinor > 0n ? fillTemplate(m["calculator.card.min"], { amount: formatMoney(card.minPriceMinor, card.currency, locale) }) : null,
            ].filter((line): line is string => line !== null);
            const window = windowText(m, card);
            const categoryName = card.cargoCategoryId === null ? null : (categoryNames.get(card.cargoCategoryId) ?? card.cargoCategoryId);
            const kindName = card.vehicleKindId === null ? null : (kindNames.get(card.vehicleKindId) ?? card.vehicleKindId);
            const initial: RateCardFormValues = {
              name: card.name,
              clientId: card.clientId ?? "",
              cargoCategoryId: card.cargoCategoryId ?? "",
              vehicleKindId: card.vehicleKindId ?? "",
              originCountry: card.originCountry,
              originCity: card.originCity ?? "",
              destinationCountry: card.destinationCountry,
              destinationCity: card.destinationCity ?? "",
              currency: card.currency,
              basePrice: minorToInput(card.basePriceMinor, card.currency),
              pricePerKm: minorToInput(card.pricePerKmMinor, card.currency),
              pricePerKg: minorToInput(card.pricePerKgMinor, card.currency),
              minPrice: minorToInput(card.minPriceMinor, card.currency),
              validFrom: card.validFrom === null ? "" : dayOf(card.validFrom),
              validTo: card.validTo === null ? "" : dayOf(card.validTo),
            };
            const showActions = canEdit && writable;
            const showDelete = canDelete && writable;
            return (
              <li key={card.id} data-testid="rate-card" data-active={card.isActive ? "true" : "false"} className={CARD_CLASS}>
                <div className="flex items-start justify-between gap-3">
                  <p className="text-xl font-bold" data-testid="rate-card-name">
                    {card.name}
                  </p>
                  <div className="flex flex-wrap justify-end gap-2">
                    <Badge tone="muted">{card.currency}</Badge>
                    {card.isActive ? null : <Badge tone="warning">{m["calculator.card.inactive"]}</Badge>}
                  </div>
                </div>
                {prices.length === 0 ? null : <p className="text-sm">{prices.join(" · ")}</p>}
                <div className="flex flex-wrap gap-2">
                  {card.clientName === null ? null : <Badge tone="muted">{card.clientName}</Badge>}
                  {categoryName === null ? null : <Badge tone="muted">{categoryName}</Badge>}
                  {kindName === null ? null : <Badge tone="muted">{kindName}</Badge>}
                  {card.originCity === null ? null : <Badge tone="muted">{fillTemplate(m["calculator.card.from"], { city: card.originCity })}</Badge>}
                  {card.destinationCity === null ? null : <Badge tone="muted">{fillTemplate(m["calculator.card.to"], { city: card.destinationCity })}</Badge>}
                  {card.originCountry === "UZ" && card.destinationCountry === "UZ" ? null : (
                    <Badge tone="muted">{fillTemplate(m["calculator.card.countries"], { origin: card.originCountry, destination: card.destinationCountry })}</Badge>
                  )}
                  {window === null ? null : <Badge tone="muted">{window}</Badge>}
                </div>
                {showActions || showDelete ? (
                  <div className="flex flex-wrap items-start gap-4">
                    {showActions ? (
                      <>
                        <RateCardForm
                          variant="link"
                          endpoint={`/api/calculator/rate-cards/${card.id}`}
                          method="PATCH"
                          initial={initial}
                          clients={withCurrent(clientOptions, card.clientId, card.clientName)}
                          categories={withCurrent(categoryOptions, card.cargoCategoryId, categoryName)}
                          kinds={withCurrent(kindOptions, card.vehicleKindId, kindName)}
                          currencies={currencyOptions}
                          errors={errors}
                          labels={labels}
                          testId={`edit-rate-card-${card.id}`}
                        />
                        <ArchiveButton
                          endpoint={`/api/calculator/rate-cards/${card.id}`}
                          isActive={card.isActive}
                          archiveLabel={m["calculator.deactivate"]}
                          restoreLabel={m["calculator.activate"]}
                          errors={errors}
                          testId={`rate-card-${card.id}`}
                        />
                      </>
                    ) : null}
                    {showDelete ? (
                      <DeleteExpenseButton
                        endpoint={`/api/calculator/rate-cards/${card.id}`}
                        errors={errors}
                        labels={{ delete: m["calculator.delete"], ask: m["calculator.delete.ask"], cancel: m["common.cancel"] }}
                        testId={`delete-rate-card-${card.id}`}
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
              {m["calculator.prev"]}
            </Link>
          ) : (
            <span />
          )}
          {hasNext ? (
            <Link href={hrefFor(query.offset + query.limit)} className="font-semibold underline underline-offset-2">
              {m["calculator.next"]}
            </Link>
          ) : null}
        </nav>
      ) : null}
    </>
  );
}