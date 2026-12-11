"use client";

import { useState, type FormEvent } from "react";
import { apiErrorText, parseApiFailure, type ErrorMessages } from "@/lib/app-ui";
import { buildRouteRequest, formatKm, type PointRow } from "@/lib/fleet-ui";
import { fillTemplate } from "@/lib/i18n/auth-messages";
import type { AppLocale } from "@/lib/i18n/locales";
import { useHydrated } from "@/lib/use-hydrated";

interface PlannerLabels {
  start: string;
  stops: string;
  name: string;
  lat: string;
  lng: string;
  addStop: string;
  removeStop: string;
  calculate: string;
  calculating: string;
  result: string;
  total: string;
  leg: string;
  estimate: string;
}

interface PlannerResult {
  totalMeters: number;
  stops: Array<{ id: string; name: string; distanceMeters: number }>;
  estimated: boolean;
}

interface ApiResult {
  route: { totalMeters: number; legs: Array<{ toId: string; distanceMeters: number }> };
  provider: string;
}

const INPUT_CLASS =
  "w-full rounded-lg border border-line bg-bg px-3 py-2 text-sm text-ink focus:outline-none focus:ring-2 focus:ring-accent";

const emptyRow = (key: string): PointRow => ({ key, name: "", lat: "", lng: "" });

export function RoutePlanner({
  labels,
  errors,
  locale,
  maxStops,
}: {
  labels: PlannerLabels;
  errors: ErrorMessages;
  locale: AppLocale;
  maxStops: number;
}) {
  const hydrated = useHydrated();
  const [start, setStart] = useState<PointRow>(() => emptyRow("start"));
  const [stops, setStops] = useState<PointRow[]>(() => [emptyRow("s1")]);
  const [nextNumber, setNextNumber] = useState(2);
  const [result, setResult] = useState<PlannerResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  /** Any change to the input makes the shown result stale. */
  function reset(): void {
    setResult(null);
    setError(null);
  }

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    reset();
    const request = buildRouteRequest(start, stops);
    if (!request.ok) {
      setError(apiErrorText(errors, { code: request.code }));
      return;
    }
    setPending(true);
    try {
      const response = await fetch("/api/routing/optimize", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(request.body),
      });
      if (!response.ok) {
        const data: unknown = await response.json().catch(() => null);
        setError(apiErrorText(errors, parseApiFailure(data)));
        return;
      }
      const data = (await response.json()) as ApiResult;
      const names = new Map(stops.map((row, index) => [row.key, row.name.trim() || `#${index + 1}`]));
      setResult({
        totalMeters: data.route.totalMeters,
        stops: data.route.legs.map((leg) => ({
          id: leg.toId,
          name: names.get(leg.toId) ?? leg.toId,
          distanceMeters: leg.distanceMeters,
        })),
        estimated: data.provider === "stub",
      });
    } catch {
      setError(apiErrorText(errors, { code: "NETWORK" }));
    } finally {
      setPending(false);
    }
  }

  function pointInputs(row: PointRow, testId: string, change: (next: PointRow) => void) {
    return (
      <div className="grid flex-1 gap-2 sm:grid-cols-3">
        {(["name", "lat", "lng"] as const).map((field) => (
          <label key={field} className="flex flex-col gap-1 text-sm">
            <span className="font-medium">{labels[field]}</span>
            <input
              value={row[field]}
              inputMode={field === "name" ? "text" : "decimal"}
              maxLength={field === "name" ? 80 : 16}
              data-testid={`${testId}-${field}`}
              onChange={(event) => {
                reset();
                change({ ...row, [field]: event.target.value });
              }}
              className={INPUT_CLASS}
            />
          </label>
        ))}
      </div>
    );
  }

  return (
    <>
      <form onSubmit={(event) => void submit(event)} data-testid="route-form">
        <fieldset disabled={!hydrated || pending} className="space-y-4 rounded-2xl border border-line bg-surface p-5">
          <h2 className="text-lg font-semibold">{labels.start}</h2>
          {pointInputs(start, "route-start", setStart)}
          <h2 className="text-lg font-semibold">{labels.stops}</h2>
          {stops.map((row, index) => (
            <div key={row.key} className="flex flex-wrap items-end gap-3">
              {pointInputs(row, `route-stop-${index}`, (next) =>
                setStops((current) => current.map((item) => (item.key === next.key ? next : item))),
              )}
              {stops.length === 1 ? null : (
                <button
                  type="button"
                  onClick={() => {
                    reset();
                    setStops((current) => current.filter((item) => item.key !== row.key));
                  }}
                  className="h-10 text-sm text-muted underline underline-offset-2 hover:text-ink"
                >
                  {labels.removeStop}
                </button>
              )}
            </div>
          ))}
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              data-testid="route-add-stop"
              disabled={stops.length >= maxStops}
              onClick={() => {
                reset();
                setStops((current) => [...current, emptyRow(`s${nextNumber}`)]);
                setNextNumber(nextNumber + 1);
              }}
              className="h-10 rounded-lg border border-line px-4 text-sm hover:border-ink disabled:opacity-60"
            >
              {labels.addStop}
            </button>
            <button
              type="submit"
              data-testid="route-submit"
              className="h-10 rounded-lg bg-accent px-5 text-sm font-semibold text-accent-ink hover:brightness-95 disabled:opacity-60"
            >
              {pending ? labels.calculating : labels.calculate}
            </button>
          </div>
        </fieldset>
      </form>

      {error === null ? null : (
        <p role="alert" data-testid="route-error" className="rounded-2xl border border-line bg-surface p-4 text-sm">
          {error}
        </p>
      )}

      {result === null ? null : (
        <section data-testid="route-result" className="space-y-3 rounded-2xl border border-line bg-surface p-5">
          <h2 className="text-lg font-semibold">{labels.result}</h2>
          <ol className="list-decimal space-y-1 pl-5 text-sm">
            {result.stops.map((stop) => (
              <li key={stop.id} data-testid="route-result-stop">
                <span className="font-medium">{stop.name}</span>{" "}
                <span className="text-muted">
                  {fillTemplate(labels.leg, { km: formatKm(stop.distanceMeters, locale) })}
                </span>
              </li>
            ))}
          </ol>
          <p className="font-semibold" data-testid="route-total">
            {fillTemplate(labels.total, { km: formatKm(result.totalMeters, locale) })}
          </p>
          {result.estimated ? <p className="text-xs text-muted">{labels.estimate}</p> : null}
        </section>
      )}
    </>
  );
}