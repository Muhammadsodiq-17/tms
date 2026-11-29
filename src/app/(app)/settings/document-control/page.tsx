import { PolicyForm } from "@/components/app/policy-form";
import { CARD_CLASS, ForbiddenNotice } from "@/components/app/ui";
import { toneClass, type Tone } from "@/lib/app-ui";
import { appMessages } from "@/lib/i18n/app-messages";
import { fillTemplate } from "@/lib/i18n/auth-messages";
import { complianceMessages, pickErrorTexts } from "@/lib/i18n/compliance-messages";
import { getComplianceDeps } from "@/server/compliance/deps";
import { loadPolicy } from "@/server/documents/policy";
import { summarizeReadiness, type ReadinessCounts } from "@/server/documents/readiness";
import { canDo, requirePageAccess } from "@/server/domain/page-context";

function CountsCard({
  title,
  counts,
  labels,
  testId,
}: {
  title: string;
  counts: ReadinessCounts;
  labels: { total: string; ready: string; expired: string; missing: string; noExpiry: string };
  testId: string;
}) {
  const items: ReadonlyArray<{ id: string; label: string; value: number; tone: Tone }> = [
    { id: "total", label: labels.total, value: counts.total, tone: "muted" },
    { id: "ready", label: labels.ready, value: counts.ready, tone: "ok" },
    { id: "expired", label: labels.expired, value: counts.expired, tone: counts.expired > 0 ? "danger" : "muted" },
    { id: "missing", label: labels.missing, value: counts.missing, tone: counts.missing > 0 ? "warning" : "muted" },
    { id: "noExpiry", label: labels.noExpiry, value: counts.noExpiry, tone: counts.noExpiry > 0 ? "warning" : "muted" },
  ];
  return (
    <section data-testid={testId} className={CARD_CLASS}>
      <h2 className="text-lg font-semibold">{title}</h2>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {items.map((item) => (
          <div key={item.id} data-testid={`${testId}-${item.id}`} className={`rounded-xl border px-3 py-2 ${toneClass(item.tone)}`}>
            <dt className="text-xs">{item.label}</dt>
            <dd className="text-2xl font-bold">{item.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

export default async function DocumentControlPage() {
  const access = await requirePageAccess("SETTINGS", "VIEW");
  const m = appMessages[access.locale];
  const c = complianceMessages[access.locale];
  if (!access.allowed) return <ForbiddenNotice messages={m} />;

  const { ctx } = access;
  const deps = getComplianceDeps();
  const [policy, summary, canEdit] = await Promise.all([
    loadPolicy(deps, ctx.companyId),
    summarizeReadiness(deps, ctx.companyId),
    canDo(ctx, "SETTINGS", "EDIT"),
  ]);

  const countLabels = {
    total: c["docs.count.total"],
    ready: c["docs.count.ready"],
    expired: c["docs.count.expired"],
    missing: c["docs.count.missing"],
    noExpiry: c["docs.count.noExpiry"],
  };

  return (
    <>
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{c["docs.title"]}</h1>
        <p className="mt-1 max-w-3xl text-sm text-muted">{c["docs.subtitle"]}</p>
      </div>

      <p className="text-sm font-medium" data-testid="docs-today">
        {fillTemplate(c["docs.today"], { date: summary.today })}
      </p>
      <div className="grid gap-4 lg:grid-cols-2">
        <CountsCard title={c["docs.drivers"]} counts={summary.drivers} labels={countLabels} testId="counts-drivers" />
        <CountsCard title={c["docs.vehicles"]} counts={summary.vehicles} labels={countLabels} testId="counts-vehicles" />
      </div>

      {canEdit ? null : (
        <p data-testid="readonly-notice" className="rounded-2xl border border-line bg-surface p-4 text-sm">
          {c["docs.readonly"]}
        </p>
      )}
      <PolicyForm
        initial={{ mode: policy.mode, warnDaysBeforeExpiry: policy.warnDaysBeforeExpiry, requiredTypes: policy.requiredTypes }}
        modes={[
          { value: "WARN_ONLY", label: c["docs.mode.WARN_ONLY"], text: c["docs.mode.WARN_ONLY.text"] },
          { value: "BLOCK_EXPIRED", label: c["docs.mode.BLOCK_EXPIRED"], text: c["docs.mode.BLOCK_EXPIRED.text"] },
          { value: "STRICT", label: c["docs.mode.STRICT"], text: c["docs.mode.STRICT.text"] },
        ]}
        types={[
          { value: "DRIVER_LICENSE", label: c["docs.type.DRIVER_LICENSE"] },
          { value: "VEHICLE_REGISTRATION", label: c["docs.type.VEHICLE_REGISTRATION"] },
          { value: "INSURANCE", label: c["docs.type.INSURANCE"] },
        ]}
        canEdit={canEdit}
        labels={{
          modeTitle: c["docs.mode.title"],
          warnDays: c["docs.warnDays"],
          requiredTypes: c["docs.requiredTypes"],
          save: c["docs.save"],
          saving: c["docs.saving"],
          saved: c["docs.saved"],
        }}
        errors={pickErrorTexts(m, c)}
      />
    </>
  );
}