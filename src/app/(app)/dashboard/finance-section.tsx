import type { AppLocale } from "@/lib/i18n/locales";
import type { ReportMessages } from "@/lib/i18n/report-messages";
import { minorFromJson } from "@/lib/money";
import { chartNumber, shareBps } from "@/lib/reports/chart-math";
import { fillTemplate, formatBps, formatJsonMoney } from "@/lib/reports/format";
import type { FinanceBlockJson, FinanceJson } from "@/lib/reports/types";
import { HBarList, MonthBars } from "./charts";

function Block({
  m,
  locale,
  block,
  showCharts,
}: {
  m: ReportMessages;
  locale: AppLocale;
  block: FinanceBlockJson;
  showCharts: boolean;
}) {
  const money = (value: string): string => formatJsonMoney(value, block.currency, locale);
  const total = block.expenseBreakdown.reduce((sum, item) => sum + minorFromJson(item.amountMinor), 0n);
  const cards = [
    { key: "revenue", label: m["finance.revenue"], value: money(block.revenueMinor) },
    { key: "expenses", label: m["finance.expenses"], value: money(block.expensesMinor) },
    { key: "net", label: m["finance.net"], value: money(block.netMinor) },
    { key: "margin", label: m["finance.margin"], value: formatBps(block.marginBps, locale) },
  ];
  return (
    <div data-testid={`finance-${block.currency}`} className="space-y-4">
      <h3 className="font-semibold">{block.currency}</h3>
      <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {cards.map((card) => (
          <div key={card.key} className="rounded-md border border-line p-4">
            <dt className="text-sm">{card.label}</dt>
            <dd data-testid={`finance-${block.currency}-${card.key}`} className="text-xl font-semibold">
              {card.value}
            </dd>
          </div>
        ))}
      </dl>
      {showCharts && (
        <div className="grid gap-4 lg:grid-cols-2">
          <section className="space-y-2 rounded-md border border-line p-4">
            <h4 className="font-medium">{m["chart.months"]}</h4>
            <MonthBars
              months={block.monthly}
              label={m["chart.months"]}
              emptyLabel={m["chart.empty"]}
              revenueLabel={m["chart.revenue"]}
              profitLabel={m["chart.profit"]}
              format={money}
            />
          </section>
          <section className="space-y-2 rounded-md border border-line p-4">
            <h4 className="font-medium">{m["chart.expenses"]}</h4>
            <HBarList
              testId={`expenses-${block.currency}`}
              emptyLabel={m["chart.empty"]}
              items={block.expenseBreakdown.map((item) => ({
                key: item.category,
                label: m[`category.${item.category}`],
                value: chartNumber(item.amountMinor),
                display: `${money(item.amountMinor)} · ${formatBps(shareBps(minorFromJson(item.amountMinor), total), locale)}`,
              }))}
            />
          </section>
        </div>
      )}
    </div>
  );
}

export function FinanceSection({ m, locale, finance }: { m: ReportMessages; locale: AppLocale; finance: FinanceJson }) {
  return (
    <section data-testid="finance" className="space-y-4">
      <h2 className="text-xl font-semibold">{m["finance.title"]}</h2>
      {finance.mode === "converted" && finance.viewCurrency !== null && (
        <p data-testid="finance-converted" className="text-sm">
          {fillTemplate(m["finance.converted"], { currency: finance.viewCurrency })}
        </p>
      )}
      {finance.missing.length > 0 && (
        <p role="status" data-testid="finance-missing" className="text-sm">
          {fillTemplate(m["finance.missing"], { currencies: finance.missing.join(", ") })}
        </p>
      )}
      {!finance.hasData && <p data-testid="finance-empty">{m["finance.empty"]}</p>}
      {finance.blocks.map((block) => (
        <Block key={block.currency} m={m} locale={locale} block={block} showCharts={finance.hasData} />
      ))}
    </section>
  );
}