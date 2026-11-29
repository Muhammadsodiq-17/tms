import { CargoRulesGrid } from "@/components/app/cargo-rules-grid";
import { EmptyState, ForbiddenNotice } from "@/components/app/ui";
import { localizedName } from "@/lib/app-ui";
import { appMessages } from "@/lib/i18n/app-messages";
import { complianceMessages, pickErrorTexts } from "@/lib/i18n/compliance-messages";
import { loadMatrix } from "@/server/cargo/rules";
import { getComplianceDeps } from "@/server/compliance/deps";
import { canDo, requirePageAccess } from "@/server/domain/page-context";

export default async function CargoRulesPage() {
  const access = await requirePageAccess("SETTINGS", "VIEW");
  const m = appMessages[access.locale];
  const c = complianceMessages[access.locale];
  if (!access.allowed) return <ForbiddenNotice messages={m} />;

  const { ctx } = access;
  const [matrix, canEdit] = await Promise.all([loadMatrix(getComplianceDeps(), ctx.companyId), canDo(ctx, "SETTINGS", "EDIT")]);

  if (matrix.categories.length === 0 || matrix.kinds.length === 0) {
    return <EmptyState title={c["cargo.empty.title"]} text={c["cargo.empty.text"]} />;
  }

  return (
    <>
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{c["cargo.title"]}</h1>
        <p className="mt-1 max-w-3xl text-sm text-muted">{c["cargo.subtitle"]}</p>
      </div>
      {canEdit ? null : (
        <p data-testid="readonly-notice" className="rounded-2xl border border-line bg-surface p-4 text-sm">
          {c["cargo.readonly"]}
        </p>
      )}
      <CargoRulesGrid
        categories={matrix.categories.map((category) => ({
          id: category.id,
          code: category.code,
          label: localizedName(category, ctx.locale),
          isUnrestricted: category.isUnrestricted,
          isActive: category.isActive,
        }))}
        kinds={matrix.kinds.map((kind) => ({ id: kind.id, code: kind.code, label: localizedName(kind, ctx.locale), isActive: kind.isActive }))}
        allowed={matrix.cells.filter((cell) => cell.allowed).map((cell) => `${cell.categoryId}|${cell.kindId}`)}
        canEdit={canEdit}
        labels={{
          category: c["cargo.col.category"],
          unrestricted: c["cargo.unrestricted"],
          anyVehicle: c["cargo.anyVehicle"],
          archived: c["cargo.archived"],
          allowedText: c["cargo.cell.allowed"],
          deniedText: c["cargo.cell.denied"],
          reset: c["cargo.reset"],
          resetConfirm: c["cargo.reset.confirm"],
          resetYes: c["cargo.reset.yes"],
          cancel: c["cargo.cancel"],
        }}
        errors={pickErrorTexts(m, c)}
      />
    </>
  );
}