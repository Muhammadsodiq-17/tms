import Link from "next/link";
import { ArchiveButton } from "@/components/app/archive-button";
import { ActionButton } from "@/components/app/fleet-actions";
import { FormPanel } from "@/components/app/form-panel";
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
import { emptyValues, pickErrorMessages, type FormField } from "@/lib/app-ui";
import { appMessages } from "@/lib/i18n/app-messages";
import { fillTemplate } from "@/lib/i18n/auth-messages";
import { CURRENCIES, formatMinor, formatMoney } from "@/lib/money";
import { canDo, requirePageAccess } from "@/server/domain/page-context";
import { listQueryFromParams, type PageParams } from "@/server/domain/params";
import { getFleetDeps } from "@/server/fleet/deps";
import { listItems } from "@/server/inventory/service";
import { hasFeature } from "@/server/plans/deps";

const DEFAULT_UNITS = { uz: "dona", ru: "шт", en: "pcs" } as const;

export default async function InventoryPage({
  searchParams,
}: {
  searchParams: Promise<PageParams & { low?: string }>;
}) {
  const access = await requirePageAccess("INVENTORY", "VIEW");
  const m = appMessages[access.locale];
  if (!access.allowed) return <ForbiddenNotice messages={m} />;

  const { ctx } = access;
  if (!(await hasFeature(ctx.companyId, "inventory"))) {
    return <UpgradeNotice messages={m} text={m["addon.inventory"]} />;
  }

  const params = await searchParams;
  const query = { ...listQueryFromParams(params), lowOnly: params.low === "1" };
  const [page, canEdit, canDelete] = await Promise.all([
    listItems(getFleetDeps(), ctx.companyId, query),
    canDo(ctx, "INVENTORY", "EDIT"),
    canDo(ctx, "INVENTORY", "DELETE"),
  ]);

  const errors = pickErrorMessages(m);
  const labels = { save: m["common.save"], saving: m["common.saving"], cancel: m["common.cancel"] };
  const fields: FormField[] = [
    { name: "sku", label: m["inventory.field.sku"], kind: "text", required: true, maxLength: 64 },
    { name: "name", label: m["inventory.field.name"], kind: "text", required: true, maxLength: 160 },
    { name: "unit", label: m["inventory.field.unit"], kind: "text", required: true, maxLength: 16 },
    { name: "minQuantity", label: m["inventory.field.minQuantity"], kind: "number" },
    { name: "unitCost", label: m["inventory.field.unitCost"], kind: "text", maxLength: 32 },
    {
      name: "currency",
      label: m["inventory.field.currency"],
      kind: "select",
      required: true,
      options: CURRENCIES.map((code) => ({ value: code, label: code })),
    },
    { name: "location", label: m["inventory.field.location"], kind: "text", maxLength: 120 },
  ];

  const addPanel = canEdit ? (
    <FormPanel
      buttonLabel={m["inventory.add"]}
      variant="primary"
      endpoint="/api/inventory"
      method="POST"
      fields={fields}
      initial={{ ...emptyValues(fields), unit: DEFAULT_UNITS[ctx.locale], currency: "UZS" }}
      errors={errors}
      labels={labels}
      testId="add-item"
    />
  ) : null;

  const filtered = query.q !== null || query.status !== "active" || query.lowOnly;
  if (page.total === 0 && !filtered) {
    return (
      <EmptyState title={m["inventory.empty.title"]} text={m["inventory.empty.text"]}>
        {addPanel}
      </EmptyState>
    );
  }

  return (
    <>
      <PageHeader title={m["inventory.title"]} total={page.total} messages={m} action={addPanel} />
      <FilterBar
        action="/inventory"
        q={query.q}
        status={query.status}
        placeholder={m["inventory.search.placeholder"]}
        messages={m}
      >
        <label className="flex h-10 items-center gap-2 text-sm">
          <input type="checkbox" name="low" value="1" defaultChecked={query.lowOnly} data-testid="filter-low" />
          <span>{m["inventory.lowOnly"]}</span>
        </label>
      </FilterBar>
      {page.items.length === 0 ? (
        <NoResults messages={m} resetHref="/inventory" />
      ) : (
        <CardList>
          {page.items.map((item) => (
            <li key={item.id} data-testid="item-card" className={CARD_CLASS}>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-lg font-semibold">
                    <Link href={`/inventory/${item.id}`} className="underline-offset-4 hover:underline">
                      {item.name}
                    </Link>
                  </p>
                  <p className="text-sm text-muted">
                    {[item.sku, item.location].filter((part): part is string => part !== null).join(" · ")}
                  </p>
                </div>
                {item.isActive ? null : <Badge tone="muted">{m["common.status.archived"]}</Badge>}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-2xl font-bold" data-testid="item-quantity">
                  {fillTemplate(m["inventory.quantity"], { count: item.quantityOnHand, unit: item.unit })}
                </span>
                {item.lowStock ? (
                  <Badge tone="warning" testId="low-stock">
                    {m["inventory.lowStock"]}
                  </Badge>
                ) : null}
                {item.unitCostMinor === 0n ? null : (
                  <Badge tone="muted">{formatMoney(item.unitCostMinor, item.currency, ctx.locale)}</Badge>
                )}
              </div>
              <div className="flex flex-wrap items-start gap-4">
                {canEdit ? (
                  <>
                    <FormPanel
                      buttonLabel={m["common.edit"]}
                      variant="link"
                      endpoint={`/api/inventory/${item.id}`}
                      method="PATCH"
                      fields={fields}
                      initial={{
                        sku: item.sku,
                        name: item.name,
                        unit: item.unit,
                        minQuantity: String(item.minQuantity),
                        unitCost: formatMinor(item.unitCostMinor, item.currency, ctx.locale),
                        currency: item.currency,
                        location: item.location ?? "",
                      }}
                      errors={errors}
                      labels={labels}
                      testId={`edit-item-${item.id}`}
                    />
                    <ArchiveButton
                      endpoint={`/api/inventory/${item.id}`}
                      isActive={item.isActive}
                      archiveLabel={m["common.archive"]}
                      restoreLabel={m["common.restore"]}
                      errors={errors}
                      testId={`item-${item.id}`}
                    />
                  </>
                ) : null}
                {canDelete ? (
                  <ActionButton
                    endpoint={`/api/inventory/${item.id}`}
                    method="DELETE"
                    label={m["fleet.delete"]}
                    confirmText={m["fleet.confirmDelete"]}
                    errors={errors}
                    testId={`delete-item-${item.id}`}
                  />
                ) : null}
              </div>
            </li>
          ))}
        </CardList>
      )}
    </>
  );
}