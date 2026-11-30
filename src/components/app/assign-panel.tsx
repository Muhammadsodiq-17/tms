"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { apiErrorText, parseApiFailure, type ErrorMessages } from "@/lib/app-ui";
import { fillTemplate } from "@/lib/i18n/auth-messages";
import { useHydrated } from "@/lib/use-hydrated";

interface AssignPanelProps {
  orderId: string;
  vehicles: ReadonlyArray<{ id: string; label: string }>;
  drivers: ReadonlyArray<{ id: string; label: string }>;
  initial: { vehicleId: string; driverId: string };
  suggested: boolean;
  labels: {
    vehicle: string;
    driver: string;
    choose: string;
    confirm: string;
    confirming: string;
    reasons: string;
    suggestion: string;
    noFree: string;
    conflict: string;
    resources: { vehicle: string; driver: string };
  };
  docTypes: Readonly<Record<string, string>>;
  docIssues: Readonly<Record<string, string>>;
  errors: ErrorMessages;
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

/** Turns the 409 bodies of the assign route into readable lines: cargo fit, document issues and trip overlaps. */
function reasonsOf(data: unknown, props: AssignPanelProps): string[] {
  const error = record(record(data)?.error);
  if (error === null) return [apiErrorText(props.errors, { code: "GENERIC" })];
  const lines: string[] = [apiErrorText(props.errors, parseApiFailure(data))];
  const check = record(error.check);
  for (const subject of ["vehicle", "driver"] as const) {
    const blocking = record(check?.[subject])?.blocking;
    if (!Array.isArray(blocking)) continue;
    for (const issue of blocking) {
      const entry = record(issue);
      if (entry === null) continue;
      const type = String(entry.documentType ?? "");
      const code = String(entry.code ?? "");
      lines.push(`${props.labels.resources[subject]}: ${props.docTypes[type] ?? type} — ${props.docIssues[code] ?? code}${typeof entry.expiresAt === "string" ? ` (${entry.expiresAt})` : ""}`);
    }
  }
  if (Array.isArray(error.conflicts)) {
    for (const conflict of error.conflicts) {
      const entry = record(conflict);
      if (entry === null) continue;
      const resource = entry.resource === "driver" ? "driver" : "vehicle";
      lines.push(fillTemplate(props.labels.conflict, { resource: props.labels.resources[resource], number: String(entry.number ?? "") }));
    }
  }
  return lines;
}

export function AssignPanel(props: AssignPanelProps) {
  const router = useRouter();
  const hydrated = useHydrated();
  const [vehicleId, setVehicleId] = useState(props.initial.vehicleId);
  const [driverId, setDriverId] = useState(props.initial.driverId);
  const [reasons, setReasons] = useState<string[]>([]);
  const [pending, setPending] = useState(false);
  const empty = props.vehicles.length === 0 || props.drivers.length === 0;
  const SELECT = "w-full rounded-lg border border-line bg-bg px-3 py-2 text-sm text-ink";

  async function confirm(): Promise<void> {
    setReasons([]);
    setPending(true);
    try {
      const response = await fetch(`/api/orders/${props.orderId}/assign`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ vehicleId, driverId }),
      });
      if (response.ok) {
        router.refresh();
        return;
      }
      let data: unknown = null;
      try {
        data = await response.json();
      } catch {
        data = null;
      }
      setReasons(reasonsOf(data, props));
    } catch {
      setReasons([apiErrorText(props.errors, { code: "NETWORK" })]);
    } finally {
      setPending(false);
    }
  }

  return (
    <section data-testid="assign-panel" data-ready={hydrated ? "true" : "false"} className="space-y-3 rounded-2xl border border-line bg-surface p-5">
      {empty ? <p className="text-sm text-muted">{props.labels.noFree}</p> : null}
      {props.suggested ? <p className="text-sm text-muted">{props.labels.suggestion}</p> : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">{props.labels.vehicle}</span>
          <select data-testid="assign-vehicle" value={vehicleId} onChange={(event) => setVehicleId(event.target.value)} className={SELECT}>
            <option value="">{props.labels.choose}</option>
            {props.vehicles.map((vehicle) => (
              <option key={vehicle.id} value={vehicle.id}>
                {vehicle.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">{props.labels.driver}</span>
          <select data-testid="assign-driver" value={driverId} onChange={(event) => setDriverId(event.target.value)} className={SELECT}>
            <option value="">{props.labels.choose}</option>
            {props.drivers.map((driver) => (
              <option key={driver.id} value={driver.id}>
                {driver.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      {reasons.length === 0 ? null : (
        <div role="alert" data-testid="assign-reasons" className="rounded-lg border border-line bg-bg px-3 py-2 text-sm">
          <p className="font-medium">{props.labels.reasons}</p>
          <ul className="mt-1 list-disc pl-5">
            {reasons.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
        </div>
      )}
      <button type="button" data-testid="assign-confirm" disabled={pending || vehicleId === "" || driverId === ""} onClick={() => void confirm()} className="h-10 rounded-lg bg-accent px-5 text-sm font-semibold text-accent-ink hover:brightness-95 disabled:opacity-60">
        {pending ? props.labels.confirming : props.labels.confirm}
      </button>
    </section>
  );
}