import { DocumentType } from "@prisma/client";
import Link from "next/link";
import { DeleteDocumentButton, DocumentUpload } from "@/components/app/document-actions";
import { Badge, CARD_CLASS, CardList, EmptyState, ForbiddenNotice, NoResults, PageHeader, SELECT_CLASS } from "@/components/app/ui";
import { appMessages } from "@/lib/i18n/app-messages";
import { fillTemplate } from "@/lib/i18n/auth-messages";
import { documentMessages, type DocumentMessageKey } from "@/lib/i18n/document-messages";
import { canDo, requirePageAccess } from "@/server/domain/page-context";
import type { PageParams } from "@/server/domain/params";
import { getDocumentsDeps } from "@/server/documents/deps";
import { parseDocumentListParams, type ParsedListParams } from "@/server/documents/schema";
import { listDocuments, listRecentOrders } from "@/server/documents/service";

const EMPTY_LIST: ParsedListParams = { q: null, type: null, orderId: null, vehicleId: null, driverId: null, clientId: null, expiry: null, limit: 50, offset: 0 };

function queryFrom(params: PageParams): ParsedListParams {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    const first = Array.isArray(value) ? value[0] : value;
    if (first !== undefined) search.set(key, first);
  }
  try {
    return parseDocumentListParams(search);
  } catch {
    return EMPTY_LIST;
  }
}

export default async function DocumentsPage({ searchParams }: { searchParams: Promise<PageParams> }) {
  const access = await requirePageAccess("DOCUMENTS", "VIEW");
  const m = appMessages[access.locale];
  const d = documentMessages[access.locale];
  // Drivers use the API for their own documents; the staff page is not for them.
  if (!access.allowed || access.ctx.role === "DRIVER") return <ForbiddenNotice messages={m} />;

  const { ctx } = access;
  const deps = getDocumentsDeps();
  const query = queryFrom(await searchParams);
  const reader = { companyId: ctx.companyId, role: ctx.role, driverId: null };
  const [page, canEdit, canDelete, canOrders] = await Promise.all([
    listDocuments(deps, reader, query),
    canDo(ctx, "DOCUMENTS", "EDIT"),
    canDo(ctx, "DOCUMENTS", "DELETE"),
    canDo(ctx, "ORDERS", "VIEW"),
  ]);
  const orders = canEdit || canOrders ? await listRecentOrders(deps, ctx.companyId, 20) : [];
  const lookup = { q: null, status: "active" as const, limit: 100, offset: 0 };
  const [vehicles, drivers, clients] = canEdit
    ? await Promise.all([
        deps.vehicles.list(ctx.companyId, { ...lookup, kindId: null }),
        deps.drivers.list(ctx.companyId, lookup),
        deps.clients.list(ctx.companyId, lookup),
      ])
    : [null, null, null];

  const typeLabel = (type: DocumentType): string => d[`documents.type.${type}` as DocumentMessageKey];
  const filtered = query.q !== null || query.type !== null || query.expiry !== null;

  if (page.total === 0 && !filtered && !canEdit) {
    return <EmptyState title={d["documents.empty.title"]} text={d["documents.empty.text"]} />;
  }

  return (
    <>
      <PageHeader title={d["documents.title"]} total={page.total} messages={m} />

      {canEdit ? (
        <DocumentUpload
          messages={d}
          types={Object.values(DocumentType).map((type) => ({ value: type, label: typeLabel(type) }))}
          orders={orders.map((order) => ({ value: order.id, label: `${order.number} · ${order.clientName}` }))}
          vehicles={(vehicles?.items ?? []).map((vehicle) => ({ value: vehicle.id, label: vehicle.plate }))}
          drivers={(drivers?.items ?? []).map((driver) => ({ value: driver.id, label: driver.fullName }))}
          clients={(clients?.items ?? []).map((client) => ({ value: client.id, label: client.name }))}
        />
      ) : null}

      <form method="get" action="/documents" role="search" data-testid="documents-filter" className="flex flex-wrap items-end gap-3 rounded-2xl border border-line bg-surface p-4">
        <label className="flex min-w-48 flex-1 flex-col gap-1 text-sm">
          <span className="font-medium">{m["common.search"]}</span>
          <input name="q" defaultValue={query.q ?? ""} placeholder={d["documents.search.placeholder"]} data-testid="documents-q" className={SELECT_CLASS} />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">{d["documents.field.type"]}</span>
          <select name="type" defaultValue={query.type ?? ""} data-testid="documents-type" className={SELECT_CLASS}>
            <option value="">{d["documents.filter.allTypes"]}</option>
            {Object.values(DocumentType).map((type) => (
              <option key={type} value={type}>
                {typeLabel(type)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">{d["documents.filter.expiry"]}</span>
          <select name="expiry" defaultValue={query.expiry ?? ""} data-testid="documents-expiry" className={SELECT_CLASS}>
            <option value="">{d["documents.filter.allExpiry"]}</option>
            <option value="expired">{d["documents.filter.expired"]}</option>
            <option value="soon">{d["documents.filter.soon"]}</option>
          </select>
        </label>
        <button type="submit" className="h-10 rounded-lg bg-accent px-4 text-sm font-semibold text-accent-ink">
          {m["common.apply"]}
        </button>
        <Link href="/documents" className="flex h-10 items-center px-2 text-sm text-muted underline underline-offset-2">
          {m["common.reset"]}
        </Link>
      </form>

      {page.items.length === 0 ? (
        <NoResults messages={m} resetHref="/documents" />
      ) : (
        <CardList>
          {page.items.map(({ record, expiry }) => (
            <li key={record.id} data-testid="document-card" className={CARD_CLASS}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate text-lg font-bold">{record.title}</p>
                  <p className="truncate text-sm text-muted">
                    {typeLabel(record.type)} · {record.fileName}
                  </p>
                </div>
                <Badge tone={expiry === "expired" ? "danger" : "muted"} testId="document-expiry">
                  {d[`documents.expiry.${expiry}` as DocumentMessageKey]}
                </Badge>
              </div>
              <div className="flex flex-wrap items-center gap-3 text-sm">
                {record.expiresAt === null ? null : <span>{fillTemplate(d["documents.expiresOn"], { date: record.expiresAt.toISOString().slice(0, 10) })}</span>}
                {record.required ? <Badge tone="muted">{d["documents.required"]}</Badge> : null}
              </div>
              <div className="flex flex-wrap items-center gap-4">
                <a href={`/api/documents/${record.id}/file`} data-testid="document-download" className="text-sm font-semibold underline underline-offset-2">
                  {d["documents.download"]}
                </a>
                <a href={`/verify/${record.qrToken}`} target="_blank" rel="noreferrer" className="text-sm underline underline-offset-2">
                  {d["documents.verifyLink"]}
                </a>
                {canDelete ? <DeleteDocumentButton id={record.id} messages={d} /> : null}
              </div>
            </li>
          ))}
        </CardList>
      )}

      {canOrders ? (
        <section data-testid="pdf-drafts" className="flex flex-col gap-3 rounded-2xl border border-line bg-surface p-5">
          <div>
            <h2 className="text-lg font-semibold">{d["documents.pdf.title"]}</h2>
            <p className="text-sm text-muted">{d["documents.pdf.text"]}</p>
          </div>
          {orders.length === 0 ? (
            <p className="text-sm text-muted">{d["documents.pdf.empty"]}</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {orders.map((order) => (
                <li key={order.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span className="font-medium">
                    {order.number} · {order.clientName}
                  </span>
                  <span className="flex gap-4">
                    <a href={`/api/documents/ttn/${order.id}`} data-testid="pdf-ttn" className="font-semibold underline underline-offset-2">
                      {d["documents.pdf.ttn"]}
                    </a>
                    {order.type === "INTERNATIONAL" ? (
                      <a href={`/api/documents/cmr/${order.id}`} data-testid="pdf-cmr" className="font-semibold underline underline-offset-2">
                        {d["documents.pdf.cmr"]}
                      </a>
                    ) : null}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}
    </>
  );
}
