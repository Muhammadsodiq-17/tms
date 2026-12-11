import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionButton, PercentForm } from "@/components/app/fleet-actions";
import { FormPanel } from "@/components/app/form-panel";
import { Badge, CARD_CLASS, ForbiddenNotice } from "@/components/app/ui";
import { emptyValues, expiryBadge, localizedName, pickErrorMessages, type FormField, type Tone } from "@/lib/app-ui";
import { chartBars, formatCenti } from "@/lib/fleet-ui";
import { appMessages } from "@/lib/i18n/app-messages";
import { fillTemplate } from "@/lib/i18n/auth-messages";
import { CURRENCIES, formatMoney } from "@/lib/money";
import { formatPlate } from "@/lib/plate";
import { getDocumentsDeps } from "@/server/documents/deps";
import { summarizeExpiry } from "@/server/documents/expiry";
import { parseDocumentListParams } from "@/server/documents/schema";
import { listDocuments } from "@/server/documents/service";
import { isoDay } from "@/server/domain/fields";
import { canDo, requirePageAccess } from "@/server/domain/page-context";
import { getFleetDeps } from "@/server/fleet/deps";
import { listFuel } from "@/server/fuel/service";
import { listMaintenance } from "@/server/maintenance/service";

const MAINTENANCE_TYPES = ["OIL", "TIRES", "INSPECTION", "REPAIR", "OTHER"] as const;
const DUE_TONES: Readonly<Record<"overdue" | "soon" | "ok", Tone>> = { overdue: "danger", soon: "warning", ok: "ok" };

export default async function VehiclePage({ params }: { params: Promise<{ id: string }> }) {
  const access = await requirePageAccess("VEHICLES", "VIEW");
  const m = appMessages[access.locale];
  if (!access.allowed) return <ForbiddenNotice messages={m} />;

  const { ctx } = access;
  const { id } = await params;
  const vehicle = await ctx.deps.vehicles.findById(ctx.companyId, id);
  if (vehicle === null) notFound();

  const deps = getFleetDeps();
  const [canEdit, canDelete, canSettings, canDocuments, canDrivers] = await Promise.all([
    canDo(ctx, "VEHICLES", "EDIT"),
    canDo(ctx, "VEHICLES", "DELETE"),
    canDo(ctx, "SETTINGS", "EDIT"),
    canDo(ctx, "DOCUMENTS", "VIEW"),
    canDo(ctx, "DRIVERS", "VIEW"),
  ]);
  // listFuel only checks the company and role of the actor; it does not use userId.
  const actor = { companyId: ctx.companyId, userId: "", role: ctx.role };
  const [fuel, maintenance, documents, warnDays, drivers] = await Promise.all([
    listFuel(deps, actor, id),
    listMaintenance(deps, ctx.companyId, id),
    canDocuments
      ? listDocuments(
          getDocumentsDeps(),
          { companyId: ctx.companyId, role: ctx.role, driverId: null },
          parseDocumentListParams(new URLSearchParams({ vehicleId: id, limit: "50" })),
        )
      : null,
    ctx.deps.documents.warnDays(ctx.companyId),
    canEdit && canDrivers
      ? ctx.deps.drivers.list(ctx.companyId, { q: null, status: "active", limit: 100, offset: 0 })
      : null,
  ]);

  const errors = pickErrorMessages(m);
  const labels = { save: m["common.save"], saving: m["common.saving"], cancel: m["common.cancel"] };
  const now = ctx.deps.now();
  const today = now.toISOString().slice(0, 10);
  const currencyOptions = CURRENCIES.map((code) => ({ value: code, label: code }));

  const fuelFields: FormField[] = [
    { name: "filledAt", label: m["fuel.field.filledAt"], kind: "date", required: true },
    { name: "liters", label: m["fuel.field.liters"], kind: "text", required: true, maxLength: 8 },
    { name: "total", label: m["fuel.field.total"], kind: "text", required: true, maxLength: 32 },
    { name: "currency", label: m["fuel.field.currency"], kind: "select", required: true, options: currencyOptions },
    { name: "odometerKm", label: m["fuel.field.odometer"], kind: "number", nullable: true },
    { name: "station", label: m["fuel.field.station"], kind: "text", maxLength: 120 },
    {
      name: "fullTank",
      label: m["fuel.field.fullTank"],
      kind: "select",
      options: [
        { value: "true", label: m["fleet.yes"] },
        { value: "false", label: m["fleet.no"] },
      ],
    },
    ...(drivers === null
      ? []
      : [
          {
            name: "driverId",
            label: m["fuel.field.driver"],
            kind: "select" as const,
            nullable: true,
            options: [
              { value: "", label: m["fleet.none"] },
              ...drivers.items.map((driver) => ({ value: driver.id, label: driver.fullName })),
            ],
          },
        ]),
  ];

  const maintenanceFields: FormField[] = [
    {
      name: "type",
      label: m["maintenance.field.type"],
      kind: "select",
      required: true,
      options: MAINTENANCE_TYPES.map((type) => ({ value: type, label: m[`maintenance.type.${type}`] })),
    },
    { name: "performedAt", label: m["maintenance.field.performedAt"], kind: "date", required: true },
    { name: "odometerKm", label: m["maintenance.field.odometer"], kind: "number", nullable: true },
    { name: "vendor", label: m["maintenance.field.vendor"], kind: "text", maxLength: 120 },
    { name: "cost", label: m["maintenance.field.cost"], kind: "text", maxLength: 32 },
    { name: "currency", label: m["maintenance.field.currency"], kind: "select", required: true, options: currencyOptions },
    { name: "nextDueAt", label: m["maintenance.field.nextDueAt"], kind: "date" },
    { name: "nextDueOdometerKm", label: m["maintenance.field.nextDueKm"], kind: "number", nullable: true },
    { name: "description", label: m["maintenance.field.description"], kind: "textarea", maxLength: 1000 },
  ];

  const bars = chartBars(fuel.intervals);

  return (
    <>
      <div>
        <Link href="/vehicles" className="text-sm text-muted underline underline-offset-2">
          {m["common.back"]}
        </Link>
        <h1 className="text-2xl font-bold tracking-wide" data-testid="vehicle-title">
          {formatPlate(vehicle.plate)}
        </h1>
        <p className="text-sm text-muted">
          {[localizedName(vehicle.kind, ctx.locale), vehicle.make, vehicle.model]
            .filter((part): part is string => part !== null)
            .join(" · ")}
          {" · "}
          {fillTemplate(m["fuel.km"], { km: vehicle.odometerKm })}
        </p>
      </div>

      {documents === null ? null : (
        <section data-testid="vehicle-documents" className={CARD_CLASS}>
          <h2 className="text-lg font-semibold">{m["vehicle.documents.title"]}</h2>
          {documents.items.length === 0 ? (
            <p className="text-sm text-muted">{m["vehicle.documents.empty"]}</p>
          ) : (
            <ul className="space-y-2">
              {documents.items.map(({ record }) => {
                const badge = expiryBadge(m, summarizeExpiry(record.expiresAt, now, warnDays));
                return (
                  <li key={record.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                    <span>{record.title}</span>
                    {badge === null ? null : <Badge tone={badge.tone}>{badge.text}</Badge>}
                  </li>
                );
              })}
            </ul>
          )}
          <Link href="/documents" className="text-sm font-semibold underline underline-offset-2">
            {m["vehicle.documents.all"]}
          </Link>
        </section>
      )}

      <section data-testid="fuel-chart" className={CARD_CLASS}>
        <h2 className="text-lg font-semibold">{m["fuel.chart.title"]}</h2>
        {bars.length === 0 ? (
          <p className="text-sm text-muted">{m["fuel.chart.empty"]}</p>
        ) : (
          <>
            <ul className="flex h-44 items-stretch gap-2">
              {bars.map((bar) => (
                <li key={bar.id} data-testid="fuel-bar" className="flex min-w-0 flex-1 flex-col justify-end gap-1">
                  <span className="truncate text-center text-xs">{formatCenti(bar.value, ctx.locale)}</span>
                  <span
                    aria-hidden="true"
                    className={`block rounded-t ${bar.anomaly ? "bg-red-600" : "bg-accent"}`}
                    style={{ height: `${bar.heightPercent * 0.8}%` }}
                  />
                </li>
              ))}
            </ul>
            <p className="text-xs text-muted">{m["fuel.chart.legend"]}</p>
          </>
        )}
      </section>

      <section data-testid="fuel-section" className={CARD_CLASS}>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">{m["fuel.title"]}</h2>
            <p className="text-sm text-muted">{fillTemplate(m["fuel.threshold"], { percent: fuel.anomalyPercent })}</p>
          </div>
          {canSettings ? (
            <PercentForm
              initial={fuel.anomalyPercent}
              label={m["fuel.thresholdLabel"]}
              saveLabel={m["common.save"]}
              errors={errors}
            />
          ) : null}
        </div>
        {canEdit ? (
          <FormPanel
            buttonLabel={m["fuel.add"]}
            variant="primary"
            endpoint={`/api/vehicles/${id}/fuel`}
            method="POST"
            fields={fuelFields}
            initial={{ ...emptyValues(fuelFields), filledAt: today, currency: "UZS", fullTank: "true" }}
            errors={errors}
            labels={labels}
            testId="add-fuel"
          />
        ) : null}
        {fuel.items.length === 0 ? (
          <p className="text-sm text-muted">{m["fuel.empty"]}</p>
        ) : (
          <ul className="divide-y divide-line">
            {fuel.items.map(({ entry, interval }) => (
              <li key={entry.id} data-testid="fuel-row" className="flex flex-wrap items-center gap-3 py-3 text-sm">
                <span className="font-medium">{isoDay(entry.filledAt)}</span>
                <span>{fillTemplate(m["fuel.liters"], { liters: formatCenti(entry.litersCenti, ctx.locale) })}</span>
                <span>{formatMoney(entry.totalMinor, entry.currency, ctx.locale)}</span>
                {entry.odometerKm === null ? null : <span>{fillTemplate(m["fuel.km"], { km: entry.odometerKm })}</span>}
                {entry.fullTank ? null : <Badge tone="muted">{m["fuel.partial"]}</Badge>}
                {interval === null ? null : (
                  <span>{fillTemplate(m["fuel.per100"], { value: formatCenti(interval.centiPer100Km, ctx.locale) })}</span>
                )}
                {interval?.anomaly === true ? (
                  <Badge tone="danger" testId="fuel-anomaly">
                    {m["fuel.anomaly"]}
                  </Badge>
                ) : null}
                {canDelete ? (
                  <ActionButton
                    endpoint={`/api/vehicles/${id}/fuel/${entry.id}`}
                    method="DELETE"
                    label={m["fleet.delete"]}
                    confirmText={m["fleet.confirmDelete"]}
                    errors={errors}
                    testId={`delete-fuel-${entry.id}`}
                  />
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section data-testid="maintenance-section" className={CARD_CLASS}>
        <h2 className="text-lg font-semibold">{m["maintenance.title"]}</h2>
        {maintenance.reminders.length === 0 ? null : (
          <div className="space-y-2">
            <h3 className="text-sm font-semibold">{m["maintenance.reminders"]}</h3>
            <ul className="space-y-2">
              {maintenance.reminders.map((reminder) => (
                <li key={reminder.entryId} data-testid="reminder" className="flex flex-wrap items-center gap-2 text-sm">
                  <Badge tone={DUE_TONES[reminder.status]}>{m[`maintenance.due.${reminder.status}`]}</Badge>
                  <span>{m[`maintenance.type.${reminder.type}`]}</span>
                  {reminder.nextDueAt === null ? null : (
                    <span>{fillTemplate(m["maintenance.nextDate"], { date: isoDay(reminder.nextDueAt) ?? "" })}</span>
                  )}
                  {reminder.nextDueOdometerKm === null ? null : (
                    <span>{fillTemplate(m["maintenance.nextKm"], { km: reminder.nextDueOdometerKm })}</span>
                  )}
                  {canEdit ? (
                    <ActionButton
                      endpoint={`/api/vehicles/${id}/maintenance/${reminder.entryId}`}
                      method="PATCH"
                      body={{ clearNextDue: true }}
                      label={m["maintenance.clearReminder"]}
                      errors={errors}
                      testId={`clear-reminder-${reminder.entryId}`}
                    />
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        )}
        {canEdit ? (
          <FormPanel
            buttonLabel={m["maintenance.add"]}
            variant="primary"
            endpoint={`/api/vehicles/${id}/maintenance`}
            method="POST"
            fields={maintenanceFields}
            initial={{ ...emptyValues(maintenanceFields), type: "OIL", performedAt: today, currency: "UZS" }}
            errors={errors}
            labels={labels}
            testId="add-maintenance"
          />
        ) : null}
        {maintenance.items.length === 0 ? (
          <p className="text-sm text-muted">{m["maintenance.empty"]}</p>
        ) : (
          <ul className="divide-y divide-line">
            {maintenance.items.map((record) => (
              <li key={record.id} data-testid="maintenance-row" className="flex flex-wrap items-center gap-3 py-3 text-sm">
                <span className="font-medium">{isoDay(record.performedAt)}</span>
                <span>{m[`maintenance.type.${record.type}`]}</span>
                {record.costMinor === 0n ? null : <span>{formatMoney(record.costMinor, record.currency, ctx.locale)}</span>}
                {record.vendor === null ? null : <span>{record.vendor}</span>}
                {record.description === null ? null : <span className="text-muted">{record.description}</span>}
                {canDelete ? (
                  <ActionButton
                    endpoint={`/api/vehicles/${id}/maintenance/${record.id}`}
                    method="DELETE"
                    label={m["fleet.delete"]}
                    confirmText={m["fleet.confirmDelete"]}
                    errors={errors}
                    testId={`delete-maintenance-${record.id}`}
                  />
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}