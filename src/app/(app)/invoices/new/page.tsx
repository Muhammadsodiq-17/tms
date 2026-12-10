import Link from "next/link";
import { InvoiceForm } from "@/components/app/invoice-form";
import { ForbiddenNotice } from "@/components/app/ui";
import { appMessages } from "@/lib/i18n/app-messages";
import { financeMessages } from "@/lib/i18n/finance-messages";
import { minorToJson } from "@/lib/money";
import { requirePageAccess } from "@/server/domain/page-context";
import { getFinanceDeps } from "@/server/finance/deps";

/** The calendar day in Tashkent, so an evening invoice is not dated yesterday. */
const todayIn = (now: Date): string => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tashkent" }).format(now);

export default async function NewInvoicePage() {
  const access = await requirePageAccess("FINANCE", "EDIT");
  const m = appMessages[access.locale];
  const f = financeMessages[access.locale];
  if (!access.allowed || access.ctx.role === "DRIVER") return <ForbiddenNotice messages={m} />;

  const { ctx, locale } = access;
  const deps = getFinanceDeps();
  const now = deps.now();
  const [clients, delivered] = await Promise.all([
    deps.clients.list(ctx.companyId, { q: null, status: "active", limit: 100, offset: 0 }),
    deps.orders.list(ctx.companyId, {
      q: null, type: null, status: "DELIVERED", clientId: null, vehicleId: null, driverId: null, from: null, to: null, overdue: false, now, limit: 100, offset: 0,
    }),
  ]);
  // Only orders that are not on a live invoice are offered; the server checks this again on save.
  const taken = new Set(await deps.invoices.orderIdsOnActiveInvoices(ctx.companyId, delivered.items.map((order) => order.id), null));
  const orders = delivered.items
    .filter((order) => !taken.has(order.id))
    .map((order) => ({ id: order.id, number: order.number, clientId: order.clientId, currency: order.currency, priceMinor: minorToJson(order.priceMinor) }));

  return (
    <>
      <div>
        <Link href="/invoices" className="text-sm text-muted underline underline-offset-2">
          {f["invoices.detail.back"]}
        </Link>
        <h1 className="mt-1 text-2xl font-bold tracking-tight">{f["invoices.new.title"]}</h1>
      </div>
      <InvoiceForm
        messages={f}
        locale={locale}
        clients={clients.items.map((client) => ({ id: client.id, name: client.name }))}
        orders={orders}
        today={todayIn(now)}
      />
    </>
  );
}