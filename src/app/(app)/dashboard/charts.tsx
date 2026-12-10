import { barPercent, chartNumber, scaleSeries } from "@/lib/reports/chart-math";

const CHART_WIDTH = 400;
const CHART_HEIGHT = 120;
const TOP = 20;
const VIEW_HEIGHT = TOP + CHART_HEIGHT + 30;

export interface BarItem {
  key: string;
  label: string;
  value: number;
  display: string;
}

/** Horizontal bars made of plain HTML. Shows the empty label when every value is zero. */
export function HBarList({ items, emptyLabel, testId }: { items: BarItem[]; emptyLabel: string; testId: string }) {
  const max = Math.max(0, ...items.map((item) => item.value));
  if (max <= 0) return <p data-testid={`${testId}-empty`}>{emptyLabel}</p>;
  return (
    <ul data-testid={testId} className="space-y-2">
      {items.map((item) => (
        <li key={item.key}>
          <div className="flex justify-between gap-2 text-sm">
            <span>{item.label}</span>
            <span>{item.display}</span>
          </div>
          <div className="h-2 rounded bg-line" aria-hidden="true">
            <div className="h-2 rounded bg-road" style={{ width: `${barPercent(item.value, max)}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

export function WeekBars({
  weeks,
  label,
  emptyLabel,
}: {
  weeks: Array<{ weekStart: string; count: number }>;
  label: string;
  emptyLabel: string;
}) {
  const counts = weeks.map((week) => week.count);
  if (counts.every((count) => count === 0)) return <p data-testid="weeks-empty">{emptyLabel}</p>;
  const { bars } = scaleSeries(counts, CHART_HEIGHT);
  const slot = CHART_WIDTH / weeks.length;
  const barWidth = slot * 0.6;
  return (
    <svg
      data-testid="weeks-chart"
      viewBox={`0 0 ${CHART_WIDTH} ${VIEW_HEIGHT}`}
      role="img"
      aria-label={label}
      className="h-auto w-full"
    >
      {weeks.map((week, index) => {
        const bar = bars[index];
        const x = index * slot + (slot - barWidth) / 2;
        const top = TOP + bar.y;
        return (
          <g key={week.weekStart}>
            <rect x={x} y={top} width={barWidth} height={bar.height} fill="currentColor" className="text-road">
              <title>{`${week.weekStart}: ${week.count}`}</title>
            </rect>
            <text x={x + barWidth / 2} y={top - 4} textAnchor="middle" fontSize="12" fill="currentColor">
              {week.count}
            </text>
            <text x={x + barWidth / 2} y={TOP + CHART_HEIGHT + 16} textAnchor="middle" fontSize="11" fill="currentColor">
              {week.weekStart.slice(5)}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

export function MonthBars({
  months,
  label,
  emptyLabel,
  revenueLabel,
  profitLabel,
  format,
}: {
  months: Array<{ month: string; revenueMinor: string; profitMinor: string }>;
  label: string;
  emptyLabel: string;
  revenueLabel: string;
  profitLabel: string;
  format: (amountJson: string) => string;
}) {
  const revenue = months.map((entry) => chartNumber(entry.revenueMinor));
  const profit = months.map((entry) => chartNumber(entry.profitMinor));
  if ([...revenue, ...profit].every((value) => value === 0)) return <p data-testid="months-empty">{emptyLabel}</p>;

  const { zeroY, bars } = scaleSeries([...revenue, ...profit], CHART_HEIGHT);
  const slot = CHART_WIDTH / months.length;
  const barWidth = slot * 0.3;
  return (
    <div className="space-y-2">
      <svg
        data-testid="months-chart"
        viewBox={`0 0 ${CHART_WIDTH} ${VIEW_HEIGHT}`}
        role="img"
        aria-label={label}
        className="h-auto w-full"
      >
        <line
          x1={0}
          x2={CHART_WIDTH}
          y1={TOP + zeroY}
          y2={TOP + zeroY}
          stroke="currentColor"
          strokeOpacity={0.35}
        />
        {months.map((entry, index) => {
          const revenueBar = bars[index];
          const profitBar = bars[months.length + index];
          const x = index * slot;
          return (
            <g key={entry.month}>
              <rect
                x={x + slot * 0.15}
                y={TOP + revenueBar.y}
                width={barWidth}
                height={revenueBar.height}
                fill="currentColor"
                className="text-road"
              >
                <title>{`${entry.month} ${revenueLabel}: ${format(entry.revenueMinor)}`}</title>
              </rect>
              <rect
                x={x + slot * 0.55}
                y={TOP + profitBar.y}
                width={barWidth}
                height={profitBar.height}
                fill="currentColor"
                fillOpacity={0.45}
                className="text-road"
              >
                <title>{`${entry.month} ${profitLabel}: ${format(entry.profitMinor)}`}</title>
              </rect>
              <text x={x + slot / 2} y={TOP + CHART_HEIGHT + 16} textAnchor="middle" fontSize="11" fill="currentColor">
                {entry.month.slice(2)}
              </text>
            </g>
          );
        })}
      </svg>
      <p className="flex flex-wrap gap-4 text-sm">
        <span>
          <span aria-hidden="true" className="mr-1 inline-block h-3 w-3 bg-road" />
          {revenueLabel}
        </span>
        <span>
          <span aria-hidden="true" className="mr-1 inline-block h-3 w-3 bg-road" style={{ opacity: 0.45 }} />
          {profitLabel}
        </span>
      </p>
    </div>
  );
}