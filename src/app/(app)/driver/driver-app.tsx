"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { canShare, isDue, mustStopSharing, nextTarget, toKmh } from "@/lib/driver/sharing";
import type { GpsMessages } from "@/lib/i18n/gps-messages";

interface Order {
  id: string;
  number: string;
  status: "ASSIGNED" | "LOADING" | "IN_TRANSIT" | "DELIVERED";
  originCity: string;
  originAddress: string | null;
  destinationCity: string;
  destinationAddress: string | null;
  cargoDescription: string;
  weightKg: number;
}

const flushQueue = () => navigator.serviceWorker?.controller?.postMessage("flush");

export function DriverApp({ m }: { m: GpsMessages }) {
  const [order, setOrder] = useState<Order | null>(null);
  const [sharing, setSharing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState(0);
  const [notice, setNotice] = useState("");
  const pendingRef = useRef(0);

  const updatePending = useCallback((count: number) => {
    pendingRef.current = count;
    setPending(count);
  }, []);

  const load = useCallback(async () => {
    // While actions are queued, the local view is ahead of the server.
    if (pendingRef.current > 0) return;
    try {
      const response = await fetch("/api/driver/order", { cache: "no-store" });
      if (response.ok) {
        const next = ((await response.json()) as { order: Order | null }).order;
        setOrder(next);
        if (next === null || !canShare(next.status)) setSharing(false);
        try {
          localStorage.setItem("driver-order", JSON.stringify(next));
        } catch {
          // Storage is optional.
        }
      } else if (response.status === 401 || response.status === 403) {
        setOrder(null);
        setSharing(false);
        try {
          localStorage.removeItem("driver-order");
        } catch {
          // Storage is optional.
        }
      }
    } catch {
      try {
        setOrder(JSON.parse(localStorage.getItem("driver-order") ?? "null") as Order | null);
      } catch {
        // Nothing cached.
      }
    }
  }, []);

  useEffect(() => {
    const worker = navigator.serviceWorker;
    const onMessage = (event: MessageEvent<{ type: string; pending: number; rejected: number }>) => {
      if (event.data?.type !== "queue") return;
      updatePending(event.data.pending);
      if (event.data.rejected > 0) setNotice(m["driver.rejected"]);
      if (event.data.pending === 0) void load();
    };
    worker?.addEventListener("message", onMessage);
    void worker?.register("/sw.js").then(() => worker.ready).then(flushQueue);
    const refresh = () => {
      flushQueue();
      void load();
    };
    const first = setTimeout(refresh, 0);
    const timer = setInterval(refresh, 60_000);
    window.addEventListener("online", refresh);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
      window.removeEventListener("online", refresh);
      worker?.removeEventListener("message", onMessage);
    };
  }, [load, m, updatePending]);

  const orderId = order?.id ?? null;
  const shareable = order !== null && canShare(order.status);

  // A new order needs a new opt-in.
  useEffect(() => {
    const reset = setTimeout(() => setSharing(false), 0);
    return () => clearTimeout(reset);
  }, [orderId]);

  useEffect(() => {
    if (!sharing || !shareable || orderId === null) return;
    let last = 0;
    let stopped = false;
    const watch = navigator.geolocation.watchPosition(
      ({ coords, timestamp }) => {
        if (stopped || !isDue(last, Date.now())) return;
        last = Date.now();
        void fetch("/api/tracking/point", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            orderId,
            lat: coords.latitude,
            lng: coords.longitude,
            speed: toKmh(coords.speed),
            heading: coords.heading !== null && coords.heading >= 0 && coords.heading < 360 ? coords.heading : null,
            time: new Date(timestamp).toISOString(),
          }),
        })
          .then((response) => {
            if (!stopped && mustStopSharing(response.status)) setSharing(false);
          })
          .catch(() => {
            // Positions are not queued: an old position has no value.
          });
      },
      () => {
        setNotice(m["driver.geoError"]);
        setSharing(false);
      },
      { enableHighAccuracy: true, maximumAge: 10_000 },
    );
    return () => {
      stopped = true;
      navigator.geolocation.clearWatch(watch);
    };
  }, [sharing, shareable, orderId, m]);

  async function submit(url: string, init: RequestInit, onDone: () => void) {
    setBusy(true);
    setNotice("");
    try {
      const response = await fetch(url, { method: "POST", ...init });
      if (response.status === 202) updatePending(pendingRef.current + 1);
      if (response.ok) onDone();
      else {
        setNotice(m["driver.error"]);
        await load();
      }
    } catch {
      setNotice(m["driver.error"]);
    }
    setBusy(false);
  }

  function changeStatus(current: Order) {
    const target = nextTarget(current.status);
    if (target === null) return;
    void submit(
      `/api/driver/status?orderId=${current.id}`,
      { headers: { "content-type": "application/json" }, body: JSON.stringify({ status: target }) },
      () => {
        setOrder({ ...current, status: target });
        if (!canShare(target)) setSharing(false);
      },
    );
  }

  function uploadProof(current: Order, file: File) {
    const form = new FormData();
    form.set("orderId", current.id);
    form.set("uploadId", crypto.randomUUID());
    form.set("file", file);
    void submit("/api/driver/pod", { body: form }, () => setNotice(m["driver.podSent"]));
  }

  const target = order === null ? null : nextTarget(order.status);

  return (
    <div className="mx-auto max-w-md space-y-4">
      <h1 className="text-2xl font-semibold">{m["driver.title"]}</h1>
      {pending > 0 && <p role="status">{m["driver.queued"].replace("{count}", String(pending))}</p>}
      {notice !== "" && <p role="alert">{notice}</p>}
      {order === null ? (
        <p>{m["driver.noOrder"]}</p>
      ) : (
        <>
          <section className="rounded-md border border-line p-4">
            <h2 className="font-semibold">{order.number}</h2>
            <p data-testid="order-status" data-status={order.status}>
              {m[`status.${order.status}`]}
            </p>
            <p>
              {[order.originCity, order.originAddress].filter(Boolean).join(", ")} →{" "}
              {[order.destinationCity, order.destinationAddress].filter(Boolean).join(", ")}
            </p>
            <p>
              {order.cargoDescription} · {order.weightKg} kg
            </p>
          </section>
          {target !== null && (
            <button
              type="button"
              data-testid="next-status"
              disabled={busy}
              onClick={() => changeStatus(order)}
              className="w-full rounded-lg bg-road px-4 py-6 text-xl font-semibold text-road-dash disabled:opacity-60"
            >
              {m[`next.${target}`]}
            </button>
          )}
          {shareable && (
            <label className="flex items-center gap-3 rounded-md border border-line p-4">
              <input
                type="checkbox"
                data-testid="share-toggle"
                checked={sharing}
                onChange={(event) => setSharing(event.target.checked)}
                className="h-6 w-6"
              />
              <span>
                {sharing ? m["driver.sharing"] : m["driver.share"]}
                {sharing && <span className="block text-sm">{m["driver.paused"]}</span>}
              </span>
            </label>
          )}
          {(order.status === "IN_TRANSIT" || order.status === "DELIVERED") && (
            <label className="block rounded-md border border-line p-4">
              <span className="mb-2 block">{m["driver.pod"]}</span>
              <input
                type="file"
                accept="image/jpeg,image/png"
                capture="environment"
                disabled={busy}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file !== undefined) uploadProof(order, file);
                  event.target.value = "";
                }}
              />
            </label>
          )}
        </>
      )}
    </div>
  );
}