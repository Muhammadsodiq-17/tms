"use client";

import { useCallback, useEffect, useState } from "react";
import type { NotificationMessages } from "@/lib/i18n/notification-messages";

type Channel = "IN_APP" | "PUSH" | "TELEGRAM" | "EMAIL" | "SMS";
type Need = Exclude<Channel, "IN_APP">;
type PushState = "checking" | "unsupported" | "notConfigured" | "denied" | "off" | "on";

interface ChannelRow {
  channel: Channel;
  enabled: boolean;
  available: boolean;
}

const button = "rounded-md border border-line px-3 py-2 text-sm";
const JSON_HEADERS = { "content-type": "application/json" };

function decodeKey(value: string): Uint8Array<ArrayBuffer> {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(value.length / 4) * 4, "=");
  const raw = atob(padded);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let index = 0; index < raw.length; index += 1) bytes[index] = raw.charCodeAt(index);
  return bytes;
}

function whenActive(registration: ServiceWorkerRegistration): Promise<ServiceWorkerRegistration> {
  if (registration.active !== null) return Promise.resolve(registration);
  const worker = registration.installing ?? registration.waiting;
  if (worker === null) return Promise.reject(new Error("no worker"));
  return new Promise((resolve, reject) => {
    worker.addEventListener("statechange", () => {
      if (worker.state === "activated") resolve(registration);
      else if (worker.state === "redundant") reject(new Error("redundant"));
    });
  });
}

export function NotificationSettings({ m }: { m: NotificationMessages }) {
  const [rows, setRows] = useState<ChannelRow[]>([]);
  const [telegram, setTelegram] = useState({ linked: false, pending: false });
  const [code, setCode] = useState<string | null>(null);
  const [pushState, setPushState] = useState<PushState>("checking");
  const [publicKey, setPublicKey] = useState<string | null>(null);
  const [notice, setNotice] = useState("");

  const refreshPush = useCallback(async () => {
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
      setPushState("unsupported");
      return;
    }
    const response = await fetch("/api/push/subscribe", { cache: "no-store" });
    const config = response.ok ? ((await response.json()) as { publicKey: string | null }) : { publicKey: null };
    setPublicKey(config.publicKey);
    if (config.publicKey === null) {
      setPushState("notConfigured");
      return;
    }
    if (Notification.permission === "denied") {
      setPushState("denied");
      return;
    }
    const registration = await navigator.serviceWorker.getRegistration("/push/");
    const existing = registration === undefined ? null : await registration.pushManager.getSubscription();
    setPushState(existing === null ? "off" : "on");
  }, []);

  const load = useCallback(async () => {
    const [preferences, link] = await Promise.all([fetch("/api/notifications/preferences"), fetch("/api/telegram/link")]);
    if (preferences.ok) setRows(((await preferences.json()) as { channels: ChannelRow[] }).channels);
    if (link.ok) setTelegram((await link.json()) as { linked: boolean; pending: boolean });
    await refreshPush().catch(() => setPushState("unsupported"));
  }, [refreshPush]);

  useEffect(() => {
    const first = setTimeout(() => void load(), 0);
    return () => clearTimeout(first);
  }, [load]);

  async function toggle(channel: Channel, enabled: boolean) {
    setRows((current) => current.map((row) => (row.channel === channel ? { ...row, enabled } : row)));
    const response = await fetch("/api/notifications/preferences", {
      method: "PUT",
      headers: JSON_HEADERS,
      body: JSON.stringify({ channel, enabled }),
    });
    setNotice(response.ok ? m.saved : m.error);
    await load();
  }

  async function telegramAction(action: "create" | "unlink") {
    const response = await fetch("/api/telegram/link", { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ action }) });
    if (!response.ok) {
      setNotice(m.error);
      return;
    }
    setNotice("");
    setCode(action === "create" ? ((await response.json()) as { code: string }).code : null);
    await load();
  }

  async function enablePush() {
    if (publicKey === null) return;
    try {
      if ((await Notification.requestPermission()) !== "granted") {
        setPushState("denied");
        return;
      }
      const registered = await navigator.serviceWorker.register("/push/sw.js", { scope: "/push/" });
      const registration = await whenActive(registered);
      const subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: decodeKey(publicKey),
      });
      const json = subscription.toJSON();
      const response = await fetch("/api/push/subscribe", {
        method: "POST",
        headers: JSON_HEADERS,
        body: JSON.stringify({ endpoint: subscription.endpoint, keys: json.keys }),
      });
      if (!response.ok) {
        await subscription.unsubscribe();
        setNotice(m.error);
      }
    } catch {
      setNotice(m.error);
    }
    await load();
  }

  async function disablePush() {
    try {
      const registration = await navigator.serviceWorker.getRegistration("/push/");
      const subscription = registration === undefined ? null : await registration.pushManager.getSubscription();
      if (subscription !== null) {
        await fetch("/api/push/subscribe", {
          method: "DELETE",
          headers: JSON_HEADERS,
          body: JSON.stringify({ endpoint: subscription.endpoint }),
        });
        await subscription.unsubscribe();
      }
    } catch {
      setNotice(m.error);
    }
    await load();
  }

  return (
    <div className="space-y-6">
      <p role="status">{notice}</p>
      <ul className="divide-y divide-line rounded-md border border-line">
        {rows.map((row) => (
          <li key={row.channel} className="px-4 py-3">
            <label className="flex items-center gap-3">
              <input
                type="checkbox"
                data-testid={`toggle-${row.channel}`}
                checked={row.enabled}
                disabled={!row.available}
                onChange={(event) => void toggle(row.channel, event.target.checked)}
                className="h-5 w-5"
              />
              <span className="font-medium">{m[`channel.${row.channel}`]}</span>
            </label>
            {!row.available && row.channel !== "IN_APP" && (
              <p className="ml-8 text-sm">{m[`needs.${row.channel as Need}`]}</p>
            )}
          </li>
        ))}
      </ul>

      <section className="space-y-2">
        <h2 className="font-semibold">{m["push.title"]}</h2>
        {pushState === "unsupported" && <p>{m["push.unsupported"]}</p>}
        {pushState === "notConfigured" && <p>{m["push.notConfigured"]}</p>}
        {pushState === "denied" && <p>{m["push.denied"]}</p>}
        {pushState === "off" && (
          <button type="button" className={button} onClick={() => void enablePush()}>
            {m["push.enable"]}
          </button>
        )}
        {pushState === "on" && (
          <>
            <p>{m["push.on"]}</p>
            <button type="button" className={button} onClick={() => void disablePush()}>
              {m["push.disable"]}
            </button>
          </>
        )}
      </section>

      <section className="space-y-2">
        <h2 className="font-semibold">{m["telegram.title"]}</h2>
        <p>{telegram.linked ? m["telegram.linked"] : telegram.pending ? m["telegram.pending"] : m["telegram.none"]}</p>
        {code !== null && (
          <div>
            <p>{m["telegram.code"]}</p>
            <code data-testid="telegram-code" className="block text-xl tracking-widest">
              {code}
            </code>
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <button type="button" className={button} onClick={() => void telegramAction("create")}>
            {m["telegram.create"]}
          </button>
          {(telegram.linked || telegram.pending) && (
            <button type="button" className={button} onClick={() => void telegramAction("unlink")}>
              {m["telegram.unlink"]}
            </button>
          )}
        </div>
      </section>
    </div>
  );
}