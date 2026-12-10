import type { ReportMessages } from "@/lib/i18n/report-messages";
import type { DashboardJson } from "@/lib/reports/types";

export function KpiCards({ m, kpis }: { m: ReportMessages; kpis: DashboardJson["kpis"] }) {
  const cards = [
    { key: "activeTrips", label: m["kpi.activeTrips"], value: String(kpis.activeTrips) },
    { key: "dueToday", label: m["kpi.dueToday"], value: String(kpis.dueToday) },
    { key: "overdue", label: m["kpi.overdue"], value: String(kpis.overdue) },
    { key: "vehicles", label: m["kpi.vehicles"], value: `${kpis.vehicles.free}/${kpis.vehicles.total}` },
    { key: "drivers", label: m["kpi.drivers"], value: `${kpis.drivers.free}/${kpis.drivers.total}` },
  ];
  return (
    <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
      {cards.map((card) => (
        <div key={card.key} data-testid={`kpi-${card.key}`} className="rounded-md border border-line p-4">
          <dt className="text-sm">{card.label}</dt>
          <dd data-testid={`kpi-${card.key}-value`} className="text-2xl font-semibold">
            {card.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}