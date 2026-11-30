import Link from "next/link";
import { Badge, ForbiddenNotice } from "@/components/app/ui";
import { toneClass, type Tone } from "@/lib/app-ui";
import { appMessages } from "@/lib/i18n/app-messages";
import { fillTemplate } from "@/lib/i18n/auth-messages";
import { orderMessages } from "@/lib/i18n/order-messages";
import { addDays, dayColumn, formatLocal, localDayStart } from "@/lib/order-ui";
import { isIsoDate } from "@/server/domain/fields";
import type { PageParams } from "@/server/domain/params";
import { requireOrdersPage } from "@/server/orders/page-access";
import { getSchedule, type ScheduleRow } from "@/server/schedule/service";

const DAYS = 7;

function Rows({ title, rows, fromMs, noTrips, testId }: { title: string; rows: ScheduleRow[]; fromMs: number; noTrips: string; testId: string }) {
  return (
    <section className="space-y-2" data-testid={testId}>
      <h2 className="text-xl font-semibold">{title}</h2>
      <div className="overflow-x-auto rounded-2xl border border-line bg-surface">
        <div className="min-w-[44rem]">
          {rows.map((row) => (
            <div key={row.id} data-testid="schedule-row" className="grid border-b border-line last:border-b-0" style={{ gridTemplateColumns: "9rem 1fr" }}>
              <div className="flex items-start gap-2 px-3 py-3 text-sm font-semibold">
                <span>{row.label}</span>
                {row.conflicts > 0 ? <Badge tone="danger">!</Badge> : null}
              </div>
              <div
                className="grid gap-0.5 py-2 pr-2"
                style={{ gridTemplateColumns: `repeat(${DAYS}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${row.lanes}, auto)` }}
              >
                {row.trips.length === 0 ? <span className="col-span-full text-xs text-muted">{noTrips}</span> : null}
                {row.trips.map((trip) => {
                  const startMs = Date.parse(trip.start);
                  const endMs = Date.parse(trip.end);
                  const first = dayColumn(startMs, fromMs, DAYS);
                  const last = dayColumn(Math.max(endMs - 1, startMs), fromMs, DAYS);
                  const tone: Tone = trip.conflict ? "danger" : trip.overdue ? "warning" : "muted";
                  return (
                    <Link
                      key={trip.id}
                      href={`/orders/${trip.id}`}
                      data-testid="schedule-trip"
                      data-conflict={trip.conflict ? "true" : "false"}
                      title={`${trip.number} · ${formatLocal(new Date(startMs))} → ${formatLocal(new Date(endMs))}`}
                      style={{ gridColumn: `${first + 1} / ${last + 2}`, gridRow: trip.lane + 1 }}
                      className={`truncate rounded-md border px-2 py-1 text-xs ${toneClass(tone)}`}
                    >
                      {trip.number} · {trip.originCity} → {trip.destinationCity}
                    </Link>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

export default async function SchedulePage({ searchParams }: { searchParams: Promise<PageParams> }) {
  const access = await requireOrdersPage("SCHEDULE", "VIEW");
  const m = appMessages[access.locale];
  const o = orderMessages[access.locale];
  if (!access.allowed) return <ForbiddenNotice messages={m} />;

  const { deps, actor } = access;
  const params = await searchParams;
  const requested = Array.isArray(params.from) ? params.from[0] : params.from;
  const today = formatLocal(deps.now()).slice(0, 10);
  const fromDay = requested !== undefined && isIsoDate(requested) ? requested : today;
  const from = localDayStart(fromDay);
  const schedule = await getSchedule(deps, actor, { from, days: DAYS });
  const fromMs = from.getTime();

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{o["schedule.title"]}</h1>
          <p className="text-sm text-muted" data-testid="schedule-range">
            {fromDay} → {addDays(fromDay, DAYS - 1)}
          </p>
        </div>
        <nav className="flex flex-wrap items-center gap-2 text-sm">
          <Link href={`/schedule?from=${addDays(fromDay, -DAYS)}`} data-testid="schedule-prev" className="rounded-lg border border-line px-3 py-2 hover:border-ink">
            {o["schedule.prev"]}
          </Link>
          <Link href={`/schedule?from=${today}`} data-testid="schedule-today" className="rounded-lg border border-line px-3 py-2 hover:border-ink">
            {o["schedule.today"]}
          </Link>
          <Link href={`/schedule?from=${addDays(fromDay, DAYS)}`} data-testid="schedule-next" className="rounded-lg border border-line px-3 py-2 hover:border-ink">
            {o["schedule.next"]}
          </Link>
        </nav>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-xs">
        <Badge tone="danger" testId="schedule-conflicts">
          {fillTemplate(o["schedule.conflicts"], { count: schedule.conflictCount })}
        </Badge>
        <Badge tone="danger">{o["schedule.legend.conflict"]}</Badge>
        <Badge tone="warning">{o["schedule.legend.overdue"]}</Badge>
      </div>

      <div className="overflow-x-auto">
        <div className="grid min-w-[44rem] text-xs text-muted" style={{ gridTemplateColumns: "9rem 1fr" }} aria-hidden="true">
          <span />
          <div className="grid pr-2" style={{ gridTemplateColumns: `repeat(${DAYS}, minmax(0, 1fr))` }}>
            {Array.from({ length: DAYS }, (_, index) => (
              <span key={index}>{addDays(fromDay, index).slice(5)}</span>
            ))}
          </div>
        </div>
      </div>

      <Rows title={o["schedule.vehicles"]} rows={schedule.vehicles} fromMs={fromMs} noTrips={o["schedule.noTrips"]} testId="schedule-vehicles" />
      <Rows title={o["schedule.drivers"]} rows={schedule.drivers} fromMs={fromMs} noTrips={o["schedule.noTrips"]} testId="schedule-drivers" />
    </>
  );
}