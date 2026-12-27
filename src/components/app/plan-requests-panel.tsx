"use client";

import { useCallback, useEffect, useState } from "react";
import { CARD_CLASS, SELECT_CLASS } from "@/components/app/ui";
import { fillTemplate } from "@/lib/i18n/auth-messages";
import type { PlanRequestMessages } from "@/lib/i18n/plan-request-messages";

interface Item {
  id: string;
  companyName: string;
  currentPlanCode: string | null;
  planCode: string | null;
  addOns: string[];
  note: string | null;
  createdAt: string;
}

const BUTTON = "min-h-10 rounded-lg border border-line px-3 py-2 text-sm font-medium hover:bg-bg disabled:opacity-50";

export function PlanRequestsPanel({ t, error }: { t: PlanRequestMessages; error: string }) {
  const [items, setItems] = useState<Item[] | null>(null);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/admin/plan-requests", { cache: "no-store" });
      if (!response.ok) return setNotice(error);
      setItems(((await response.json()) as { items: Item[] }).items);
    } catch {
      setNotice(error);
    }
  }, [error]);

  useEffect(() => {
    const first = setTimeout(() => void load(), 0);
    return () => clearTimeout(first);
  }, [load]);

  async function decide(id: string, body: { action: "approve" } | { action: "reject"; reason: string }) {
    setBusy(true);
    setNotice(null);
    try {
      const response = await fetch(`/api/admin/plan-requests/${id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!response.ok) {
        const data = (await response.json().catch(() => null)) as { error?: Record<string, unknown> } | null;
        const failure = data?.error;
        if (failure?.code === "PLAN_LIMIT_EXCEEDED") {
          const value = (name: string) => String(failure[name] ?? "∞");
          setNotice(
            fillTemplate(t["admin.limit"], {
              vehicles: value("vehicles"),
              maxVehicles: value("maxVehicles"),
              users: value("users"),
              maxUsers: value("maxUsers"),
            }),
          );
        } else {
          setNotice(failure?.code === "REQUEST_NOT_PENDING" ? t["apiError.REQUEST_NOT_PENDING"] : error);
        }
      }
      await load();
    } catch {
      setNotice(error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4" data-testid="plan-requests">
      {notice === null ? null : (
        <p role="alert" data-testid="plan-requests-notice" className="rounded-lg border border-line bg-surface px-4 py-3 text-sm">
          {notice}
        </p>
      )}
      {items !== null && items.length === 0 ? <p className="text-sm text-muted">{t["admin.empty"]}</p> : null}
      {items?.map((item) => (
        <section key={item.id} data-testid={`plan-request-${item.id}`} className={CARD_CLASS}>
          <h2 className="font-semibold">{`${t["admin.company"]}: ${item.companyName}`}</h2>
          <p className="text-sm">{`${t["admin.current"]}: ${item.currentPlanCode ?? "-"}`}</p>
          <p className="text-sm">{`${t["admin.requested"]}: ${[item.planCode, ...item.addOns].filter(Boolean).join(", ")}`}</p>
          <p className="text-sm text-muted">{`${t["admin.date"]}: ${item.createdAt.slice(0, 10)}`}</p>
          {item.note === null ? null : <p className="text-sm">{`${t["admin.note"]}: ${item.note}`}</p>}
          <input
            aria-label={t["admin.reason"]}
            placeholder={t["admin.reason"]}
            maxLength={500}
            value={reasons[item.id] ?? ""}
            onChange={(event) => setReasons((current) => ({ ...current, [item.id]: event.target.value }))}
            className={SELECT_CLASS}
          />
          <div className="flex flex-wrap gap-2">
            <button type="button" className={BUTTON} disabled={busy} onClick={() => void decide(item.id, { action: "approve" })}>
              {t["admin.approve"]}
            </button>
            <button
              type="button"
              className={BUTTON}
              disabled={busy || (reasons[item.id] ?? "").trim().length < 3}
              onClick={() => void decide(item.id, { action: "reject", reason: (reasons[item.id] ?? "").trim() })}
            >
              {t["admin.reject"]}
            </button>
          </div>
        </section>
      ))}
    </div>
  );
}
