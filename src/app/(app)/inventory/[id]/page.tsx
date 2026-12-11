import Link from "next/link";
import { notFound } from "next/navigation";
import { FormPanel } from "@/components/app/form-panel";
import { Badge, CARD_CLASS, ForbiddenNotice, UpgradeNotice } from "@/components/app/ui";
import { emptyValues, pickErrorMessages, type FormField } from "@/lib/app-ui";
import { appMessages } from "@/lib/i18n/app-messages";
import { fillTemplate } from "@/lib/i18n/auth-messages";
import { formatMoney } from "@/lib/money";
import { formatPlate } from "@/lib/plate";
import { isoDay } from "@/server/domain/fields";
import { canDo, requirePageAccess } from "@/server/domain/page-context";
import { getFleetDeps } from "@/server/fleet/deps";
import { getItem } from "@/server/inventory/service";
import { hasFeature } from "@/server/plans/deps";

const MOVEMENT_TYPES = ["IN", "OUT", "ADJUSTMENT"] as const;

export default async function InventoryItemPage({ params }: { params: Promise<{ id: string }> }) {
  const access = await requirePageAccess("INVENTORY", "VIEW");
  const m = appMessages[access.locale];
  if (!access.allowed) return <ForbiddenNotice messages={m} />;

  const { ctx } = access;
  if (!(await hasFeature(ctx.companyId, "inventory"))) {
    return <UpgradeNotice messages={m} text={m["addon.inventory"]} />;
  }

  const { id } = await params;
  const deps = getFleetDeps();
  if ((await deps.inventory.findById(ctx.companyId, id)) === null) notFound();

  const [{ item, movements }, canEdit, canVehicles] = await Promise.all([
    getItem(deps, ctx.companyId, id),
    canDo(ctx, "INVENTORY", "EDIT"),
    canDo(ctx, "VEHICLES", "VIEW"),
  ]);
  const vehicles = canVehicles
    ? (await ctx.deps.vehicles.list(ctx.companyId, { q: null, status: "all", limit: 100, offset: 0, kindId: null }))
        .items
    : [];
  const plates = new Map(vehicles.map((vehicle) => [vehicle.id, formatPlate(vehicle.plate)]));

  const errors = pickErrorMessages(m);
  const labels = { save: m["common.save"], saving: m["common.saving"], cancel: m["common.cancel"] };
  const fields: FormField[] = [
    {
      name: "type",
      label: m["inventory.field.type"],
      kind: "select",
      required: true,
      options: MOVEMENT_TYPES.map((type) => ({ value: type, label: m[`inventory.movement.${type}`] })),
    },
    { name: "quantity", label: m["inventory.field.quantity"], kind: "text", required: true, maxLength: 11 },
    { name: "unitCost", label: m["inventory.field.unitCost"], kind: "text", maxLength: 32 },
    {
      name: "vehicleId",
      label: m["inventory.field.vehicle"],
      kind: "select",
      nullable: true,
      options: [
        { value: "", label: m["fleet.none"] },
        ...vehicles
          .filter((vehicle) => vehicle.isActive)
          .map((vehicle) => ({ value: vehicle.id, label: formatPlate(vehicle.plate) })),
      ],
    },
    { name: "occurredAt", label: m["inventory.field.occurredAt"], kind: "date" },
    { name: "note", label: m["inventory.field.note"], kind: "textarea", maxLength: 500 },
  ];

  return (
    <>
      <div>
        <Link href="/inventory" className="text-sm text-muted underline underline-offset-2">
          {m["common.back"]}
        </Link>
        <h1 className="text-2xl font-bold tracking-tight">{item.name}</h1>
        <p className="text-sm text-muted">{item.sku}</p>
      </div>

      <section className={CARD_CLASS}>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-3xl font-bold" data-testid="item-quantity">
            {fillTemplate(m["inventory.quantity"], { count: item.quantityOnHand, unit: item.unit })}
          </span>
          {item.lowStock ? (
            <Badge tone="warning" testId="low-stock">
              {m["inventory.lowStock"]}
            </Badge>
          ) : null}
          {item.isActive ? null : <Badge tone="muted">{m["common.status.archived"]}</Badge>}
        </div>
        {canEdit && item.isActive ? (
          <FormPanel
            buttonLabel={m["inventory.move"]}
            variant="primary"
            endpoint={`/api/inventory/${item.id}/movements`}
            method="POST"
            fields={fields}
            initial={{
              ...emptyValues(fields),
              type: "IN",
              occurredAt: ctx.deps.now().toISOString().slice(0, 10),
            }}
            errors={errors}
            labels={labels}
            testId="add-movement"
          />
        ) : null}
      </section>

      <section className={CARD_CLASS}>
        <h2 className="text-lg font-semibold">{m["inventory.history"]}</h2>
        {movements.length === 0 ? (
          <p className="text-sm text-muted">{m["inventory.history.empty"]}</p>
        ) : (
          <ul className="divide-y divide-line">
            {movements.map((movement) => (
              <li key={movement.id} data-testid="movement-row" className="flex flex-wrap items-center gap-3 py-3 text-sm">
                <span className="font-medium">{isoDay(movement.occurredAt)}</span>
                <span>{m[`inventory.movement.${movement.type}`]}</span>
                <span className="font-semibold">
                  {movement.quantityDelta > 0 ? `+${movement.quantityDelta}` : movement.quantityDelta}
                </span>
                {movement.unitCostMinor === null || movement.currency === null ? null : (
                  <span>{formatMoney(movement.unitCostMinor, movement.currency, ctx.locale)}</span>
                )}
                {movement.vehicleId === null ? null : <span>{plates.get(movement.vehicleId)}</span>}
                {movement.note === null ? null : <span className="text-muted">{movement.note}</span>}
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}