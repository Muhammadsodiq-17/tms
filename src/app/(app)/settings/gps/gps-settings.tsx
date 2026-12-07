"use client";

import { useCallback, useEffect, useState } from "react";
import type { GpsMessages } from "@/lib/i18n/gps-messages";

interface Device {
  vehicleId: string;
  plate: string;
  deviceId: string | null;
}
interface Status {
  vehiclesWithDevice: number;
  vehiclesReporting: number;
  lastPointAt: string | null;
}

const button = "rounded-md border border-line px-3 py-2 text-sm";

export function GpsSettings({ m, isOwner, appUrl }: { m: GpsMessages; isOwner: boolean; appUrl: string }) {
  const [devices, setDevices] = useState<Device[]>([]);
  const [status, setStatus] = useState<Status | null>(null);
  const [prefix, setPrefix] = useState<string | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    const [list, counts] = await Promise.all([fetch("/api/gps/devices"), fetch("/api/gps/status")]);
    if (list.ok) setDevices(((await list.json()) as { items: Device[] }).items);
    if (counts.ok) setStatus((await counts.json()) as Status);
    if (!isOwner) return;
    const keys = await fetch("/api/gps/keys");
    if (keys.ok) setPrefix(((await keys.json()) as { key: { prefix: string } | null }).key?.prefix ?? null);
  }, [isOwner]);

  useEffect(() => {
    const first = setTimeout(() => void load(), 0);
    return () => clearTimeout(first);
  }, [load]);

  async function keyAction(action: "create" | "rotate" | "revoke") {
    const response = await fetch("/api/gps/keys", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action }),
    });
    if (!response.ok) {
      setNotice(m["settings.error"]);
      return;
    }
    setSecret(((await response.json()) as { apiKey?: string }).apiKey ?? null);
    setNotice("");
    await load();
  }

  async function saveDevice(vehicleId: string, value: string) {
    const response = await fetch(`/api/gps/devices/${vehicleId}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ deviceId: value.trim() === "" ? null : value.trim() }),
    });
    setNotice(response.ok ? m["settings.saved"] : m["settings.error"]);
    await load();
  }

  const sample = [
    `curl -X POST ${appUrl}/api/gps/ingest \\`,
    `  -H "x-api-key: <API_KEY>" \\`,
    `  -H "content-type: application/json" \\`,
    `  -d '{"points":[{"deviceId":"<DEVICE_ID>","lat":41.3111,"lng":69.2797,"speed":52,"heading":90,"time":"2026-12-04T06:00:00Z"}]}'`,
  ].join("\n");

  return (
    <div className="space-y-6">
      <p role="status">{notice}</p>
      {status !== null && (
        <dl className="grid gap-3 sm:grid-cols-3">
          {[
            [m["settings.withDevice"], status.vehiclesWithDevice],
            [m["settings.reporting"], status.vehiclesReporting],
            [m["settings.lastPoint"], status.lastPointAt === null ? "—" : new Date(status.lastPointAt).toLocaleString()],
          ].map(([label, value]) => (
            <div key={String(label)} className="rounded-md border border-line p-3">
              <dt className="text-sm">{label}</dt>
              <dd className="text-xl font-semibold">{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {isOwner && (
        <section className="space-y-2">
          <h2 className="font-semibold">{m["settings.key"]}</h2>
          <p>{prefix === null ? m["settings.noKey"] : `${prefix}…`}</p>
          {secret !== null && (
            <div>
              <p>{m["settings.once"]}</p>
              <code className="block break-all">{secret}</code>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            {prefix === null ? (
              <button type="button" className={button} onClick={() => void keyAction("create")}>
                {m["settings.create"]}
              </button>
            ) : (
              <>
                <button type="button" className={button} onClick={() => void keyAction("rotate")}>
                  {m["settings.rotate"]}
                </button>
                <button type="button" className={button} onClick={() => void keyAction("revoke")}>
                  {m["settings.revoke"]}
                </button>
              </>
            )}
          </div>
        </section>
      )}
      <ul className="space-y-2">
        {devices.map((device) => (
          <li key={device.vehicleId}>
            <form
              className="flex flex-wrap items-center gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                const value = new FormData(event.currentTarget).get("deviceId");
                void saveDevice(device.vehicleId, typeof value === "string" ? value : "");
              }}
            >
              <label className="w-32 font-medium" htmlFor={device.vehicleId}>
                {device.plate}
              </label>
              <input
                id={device.vehicleId}
                name="deviceId"
                maxLength={64}
                defaultValue={device.deviceId ?? ""}
                placeholder={m["settings.device"]}
                className="rounded-md border border-line bg-bg px-3 py-2 text-sm"
              />
              <button type="submit" className={button}>
                {m["settings.save"]}
              </button>
            </form>
          </li>
        ))}
      </ul>
      <section>
        <h2 className="font-semibold">{m["settings.sample"]}</h2>
        <pre className="overflow-x-auto rounded-md border border-line p-3 text-xs">{sample}</pre>
      </section>
    </div>
  );
}