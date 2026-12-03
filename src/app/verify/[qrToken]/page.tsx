import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { LOCALE_COOKIE, resolveLocale } from "@/lib/i18n";
import { documentMessages, type DocumentMessageKey } from "@/lib/i18n/document-messages";
import { prisma } from "@/lib/prisma";
import { createDocumentFileRepo } from "@/server/documents/prisma-repos";
import { lookupPublicView } from "@/server/documents/verify";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "TMS", robots: { index: false, follow: false }, referrer: "no-referrer" };

/**
 * Public page, no session. It shows document type, number, validity and company name only:
 * the data comes from a narrow projection, so prices, names and notes never reach this code.
 */
export default async function VerifyPage({ params }: { params: Promise<{ qrToken: string }> }) {
  const { qrToken } = await params;
  const store = await cookies();
  const d = documentMessages[resolveLocale(store.get(LOCALE_COOKIE)?.value)];
  const view = await lookupPublicView({ files: createDocumentFileRepo(prisma), now: () => new Date() }, qrToken);
  if (view === null) notFound();

  const rows: Array<[string, string]> = [
    [d["verify.type"], d[`documents.type.${view.type}` as DocumentMessageKey]],
    [d["verify.number"], view.number ?? d["verify.noNumber"]],
    [d["verify.company"], view.companyName],
    [d["verify.validUntil"], view.expiresOn ?? d["verify.noExpiry"]],
  ];

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-5 p-6">
      <h1 className="text-2xl font-bold tracking-tight">{d["verify.title"]}</h1>
      <p
        role="status"
        data-testid="verify-status"
        data-status={view.status}
        className={`rounded-2xl border px-4 py-3 text-lg font-semibold ${view.status === "VALID" ? "border-line bg-surface" : "border-red-600 bg-surface text-red-700"}`}
      >
        {d[`verify.status.${view.status}` as DocumentMessageKey]}
      </p>
      <dl className="flex flex-col gap-3 rounded-2xl border border-line bg-surface p-5" data-testid="verify-details">
        {rows.map(([label, value]) => (
          <div key={label} className="flex flex-col gap-0.5">
            <dt className="text-xs font-medium uppercase tracking-wide text-muted">{label}</dt>
            <dd className="text-base font-semibold">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-sm text-muted">{d["verify.note"]}</p>
    </main>
  );
}
