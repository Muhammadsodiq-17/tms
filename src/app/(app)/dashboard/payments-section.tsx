import type { AppLocale } from "@/lib/i18n/locales";
import type { ReportMessages } from "@/lib/i18n/report-messages";
import { formatJsonMoney } from "@/lib/reports/format";
import type { FinanceJson } from "@/lib/reports/types";

export function PaymentsSection({ m, locale, finance }: { m: ReportMessages; locale: AppLocale; finance: FinanceJson }) {
  const empty = finance.blocks.every((block) => block.receivedMinor === "0" && block.pendingMinor === "0");
  return (
    <section data-testid="payments" className="space-y-3">
      <h2 className="text-xl font-semibold">{m["payments.title"]}</h2>
      {empty ? (
        <p data-testid="payments-empty">{m["chart.empty"]}</p>
      ) : (
        <ul className="space-y-3">
          {finance.blocks.map((block) => (
            <li key={block.currency} data-testid={`payments-${block.currency}`} className="rounded-md border border-line p-4">
              <h3 className="mb-2 font-semibold">{block.currency}</h3>
              <dl className="grid gap-3 sm:grid-cols-2">
                <div>
                  <dt className="text-sm">{m["payments.received"]}</dt>
                  <dd data-testid={`payments-${block.currency}-received`} className="text-xl font-semibold">
                    {formatJsonMoney(block.receivedMinor, block.currency, locale)}
                  </dd>
                </div>
                <div>
                  <dt className="text-sm">{m["payments.pending"]}</dt>
                  <dd data-testid={`payments-${block.currency}-pending`} className="text-xl font-semibold">
                    {formatJsonMoney(block.pendingMinor, block.currency, locale)}
                  </dd>
                </div>
              </dl>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}