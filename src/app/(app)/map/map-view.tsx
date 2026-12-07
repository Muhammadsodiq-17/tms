"use client";

import { useCallback, useEffect, useState } from "react";
import { io } from "socket.io-client";
import type { GpsMessages } from "@/lib/i18n/gps-messages";

interface Data {
  markers: Array<{ id: string; label: string; x: number; y: number }>;
  vehicles: Array<{ vehicleId: string; plate: string; recordedAt: string | null; speed: number | null }>;
}

export function MapView({ m }: { m: GpsMessages }) {
  const [data, setData] = useState<Data | null>(null);

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/gps/positions", { cache: "no-store" });
      if (response.ok) setData((await response.json()) as Data);
      else if (response.status === 401 || response.status === 403) setData(null);
    } catch {
      // Offline: keep the last picture.
    }
  }, []);

  useEffect(() => {
    const first = setTimeout(() => void load(), 0);
    const poll = setInterval(() => void load(), 60_000);
    const socket = io();
    socket.on("positions", () => void load());
    socket.on("connect", () => void load());
    return () => {
      clearTimeout(first);
      clearInterval(poll);
      socket.close();
    };
  }, [load]);

  if (data === null) return null;

  return (
    <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
      <div className="rounded-md border border-line">
        <svg viewBox="0 0 1000 600" role="img" aria-label={m["map.title"]} className="h-auto w-full">
          {data.markers.map((marker) => (
            <g key={marker.id} transform={`translate(${marker.x} ${marker.y})`}>
              <circle r="9" fill="currentColor" />
              <text y="-16" textAnchor="middle" fontSize="20" fill="currentColor">
                {marker.label}
              </text>
            </g>
          ))}
          {data.markers.length === 0 && (
            <text x="500" y="300" textAnchor="middle" fontSize="24" fill="currentColor">
              {m["map.empty"]}
            </text>
          )}
        </svg>
      </div>
      <ul className="divide-y divide-line rounded-md border border-line">
        {data.vehicles.map((vehicle) => (
          <li key={vehicle.vehicleId} className="flex justify-between gap-3 px-3 py-2 text-sm">
            <span className="font-medium">{vehicle.plate}</span>
            <span>
              {vehicle.recordedAt === null ? m["map.noPosition"] : new Date(vehicle.recordedAt).toLocaleString()}
              {vehicle.speed === null ? "" : ` · ${Math.round(vehicle.speed)} km/h`}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}