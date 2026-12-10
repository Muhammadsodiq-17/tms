"use client";

import { useEffect, useState } from "react";
import type { AppLocale } from "@/lib/i18n/locales";
import type { ReportMessages } from "@/lib/i18n/report-messages";
import type { DashboardJson } from "@/lib/reports/types";
import { Checklist } from "./checklist";
import { HBarList, WeekBars } from "./charts";
import { FinanceSection } from "./finance-section";
import { KpiCards } from "./kpi-cards";
import { PaymentsSection } from "./payments-section";

type Kind = "month" | "quarter" | "year";
const KINDS: readonly Kind[] = ["month", "quarter", "year"];

type State = { status: "loading" } | { status: "error"; denied: boolean } | { status: "ready"; data: DashboardJson };

const MONTH_KEY = /^\d{4}-\d{2}$/;
const buttonClass = "rounded-md border border-line px-3 py-2 text-sm";

export function DashboardView({ m, locale }: { m: ReportMessages; locale: AppLocale }) {
  const [kind, setKind] = useState<Kind>("month");
  const [state, setState] = useState<State>({ status: "loading" });

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setState({ status: "loading" });
      fetch(`/api/reports/dashboard?period=${kind}`, { cache: "no-store", signal: controller.signal })
        .then(async (response) => {
          if (response.ok) setState({ status: "ready", data: (await response.json()) as DashboardJson });
          else setState({ status: "error", denied: response.status === 401 || response.status === 403 });
        })
        .catch((error: unknown) => {
          if (error instanceof DOMException && error.name === "AbortError") return;
          setState({ status: "error", denied: false });
        });
    }, 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [kind]);

  const data = state.status === "ready" ? state.data : null;
  const exportMonth = data !== null && data.period.kind === "month" && MONTH_KEY.test(data.period.key) ? data.period.key : null;
  const exportHref = (format: "xlsx" | "pdf"): string =>
    `/api/reports/export?format=${format}${exportMonth === null ? "" : `&month=${exportMonth}`}`;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="group" aria-label={m["period.label"]} className="flex gap-2">
          {KINDS.map((option) => (
            <button
              key={option}
              type="button"
              data-testid={`period-${option}`}
              aria-pressed={kind === option}
              onClick={() => setKind(option)}
              className={`${buttonClass} ${kind === option ? "bg-road text-road-dash" : ""}`}
            >
              {m[`period.${option}`]}
            </button>
          ))}
        </div>
        {data !== null && data.period.kind === "month" && (
          <div className="flex gap-2">
            <a href={exportHref("xlsx")} data-testid="export-xlsx" className={buttonClass}>
              {m["export.xlsx"]}
            </a>
            <a href={exportHref("pdf")} data-testid="export-pdf" className={buttonClass}>
              {m["export.pdf"]}
            </a>
          </div>
        )}
      </div>

      {state.status === "loading" && <p role="status">{m.loading}</p>}
      {state.status === "error" && <p role="alert">{state.denied ? m["access.denied"] : m.error}</p>}

      {data !== null && (
        <>
          {!data.checklist.complete && <Checklist m={m} checklist={data.checklist} />}
          <KpiCards m={m} kpis={data.kpis} />
          <div className="grid gap-4 lg:grid-cols-2">
            <section className="space-y-2 rounded-md border border-line p-4">
              <h2 className="font-semibold">{m["chart.status"]}</h2>
              <HBarList
                testId="status-chart"
                emptyLabel={m["chart.empty"]}
                items={data.ordersByStatus.map((entry) => ({
                  key: entry.status,
                  label: m[`status.${entry.status}`],
                  value: entry.count,
                  display: String(entry.count),
                }))}
              />
            </section>
            <section className="space-y-2 rounded-md border border-line p-4">
              <h2 className="font-semibold">{m["chart.weeks"]}</h2>
              <WeekBars weeks={data.tripsPerWeek} label={m["chart.weeks"]} emptyLabel={m["chart.empty"]} />
            </section>
          </div>
          {data.finance !== null && <FinanceSection m={m} locale={locale} finance={data.finance} />}
          {data.finance !== null && <PaymentsSection m={m} locale={locale} finance={data.finance} />}
        </>
      )}
    </div>
  );
}