"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { CARD_CLASS, SELECT_CLASS as FIELD_CLASS } from "@/components/app/ui";
import { StatusPill } from "@/components/ui/status-pill";
import {
  addOnActions,
  addOnStateLabel,
  bannerView,
  errorText,
  featureLabel,
  formatDate,
  formatMinor,
  planActionFor,
  planPriceLabel,
  type AddOnsResponse,
  type BannerTone,
  type SubscriptionResponse,
} from "@/lib/billing-view";
import { fillTemplate } from "@/lib/i18n/auth-messages";
import type { BillingMessages } from "@/lib/i18n/billing-messages";
import type { AppLocale } from "@/lib/i18n/locales";
import type { PlanRequestMessages } from "@/lib/i18n/plan-request-messages";
import { PlanRequestForm, type Draft } from "./plan-request-form";

type LoadState = "loading" | "ready" | "forbidden" | "error";
type RequestTarget = { kind: "ENTERPRISE" };
interface LatestRequest {
  status: "PENDING" | "APPROVED" | "REJECTED";
  addOns: string[];
  decisionReason: string | null;
}
type Notice = { kind: "ok" | "error"; text: string } | null;

const JSON_HEADERS = { "content-type": "application/json" };
const BUTTON = "min-h-10 rounded-lg border border-line px-3 py-2 text-sm font-medium hover:bg-bg disabled:opacity-50";
const PRIMARY_BUTTON =
  "min-h-10 rounded-lg bg-accent px-3 py-2 text-sm font-semibold text-accent-ink hover:brightness-95 disabled:opacity-50";

const BANNER_CLASS: Record<BannerTone, string> = {
  info: "border-line bg-surface",
  warning: "border-warning-line bg-warning-bg text-warning-fg",
  danger: "border-danger-line bg-danger-bg text-danger-fg",
};

async function readJson(response: Response): Promise<unknown> {
  return response.json().catch(() => null);
}

export function BillingClient({ m, t, locale }: { m: BillingMessages; t: PlanRequestMessages; locale: AppLocale }) {
  const [state, setState] = useState<LoadState>("loading");
  const [data, setData] = useState<SubscriptionResponse | null>(null);
  const [addOns, setAddOns] = useState<AddOnsResponse | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [latest, setLatest] = useState<LatestRequest | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [target, setTarget] = useState<RequestTarget | null>(null);
  const [contactName, setContactName] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [note, setNote] = useState("");

  const load = useCallback(async () => {
    try {
      const [subscription, list, requests] = await Promise.all([
        fetch("/api/billing/subscription", { cache: "no-store" }),
        fetch("/api/billing/addons", { cache: "no-store" }),
        fetch("/api/billing/plan-requests", { cache: "no-store" }),
      ]);
      if (subscription.status === 403 || list.status === 403) {
        setState("forbidden");
        return;
      }
      if (!subscription.ok || !list.ok || !requests.ok) {
        setState("error");
        return;
      }
      setData((await subscription.json()) as SubscriptionResponse);
      setAddOns((await list.json()) as AddOnsResponse);
      setLatest(((await requests.json()) as { request: LatestRequest | null }).request);
      setState("ready");
    } catch {
      setState("error");
    }
  }, []);

  useEffect(() => {
    const first = setTimeout(() => void load(), 0);
    return () => clearTimeout(first);
  }, [load]);

  async function post(path: string, body: unknown, busyKey: string): Promise<Response | null> {
    setBusy(busyKey);
    setNotice(null);
    try {
      return await fetch(path, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify(body) });
    } catch {
      setNotice({ kind: "error", text: m.error });
      return null;
    } finally {
      setBusy(null);
    }
  }

  async function sendPlanRequest(body: { planCode: string | null; addOns: string[]; note: string }) {
    const response = await post("/api/billing/plan-requests", body, "plan-request");
    if (response === null) return;
    if (!response.ok) {
      const data = (await readJson(response)) as { error?: { code?: string } } | null;
      const text = data?.error?.code === "PLAN_REQUEST_PENDING" ? t["apiError.PLAN_REQUEST_PENDING"] : errorText(m, data);
      setNotice({ kind: "error", text });
      return;
    }
    setDraft(null);
    await load();
  }

  async function deactivate(code: string) {
    const response = await post("/api/billing/addons", { code, action: "deactivate" }, `addon-${code}`);
    if (response === null) return;
    if (!response.ok) {
      setNotice({ kind: "error", text: errorText(m, await readJson(response)) });
      return;
    }
    setNotice({ kind: "ok", text: m["addons.deactivated"] });
    await load();
  }

  function openRequest(next: RequestTarget) {
    setTarget(next);
    setNotice(null);
  }

  async function submitRequest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (target === null) return;
    const common = { contactName, contactPhone, note };
    const body = { kind: target.kind, ...common };
    const response = await post("/api/billing/request", body, "request");
    if (response === null) return;
    if (!response.ok) {
      setNotice({ kind: "error", text: errorText(m, await readJson(response)) });
      return;
    }
    setTarget(null);
    setNote("");
    setNotice({ kind: "ok", text: m["request.sent"] });
    await load();
  }

  if (state === "loading") return <p role="status">{m.loading}</p>;
  if (state === "forbidden") {
    return (
      <p role="alert" data-testid="forbidden" className="rounded-2xl border border-line bg-surface p-6 text-sm">
        {m.forbidden}
      </p>
    );
  }
  if (state === "error" || data === null || addOns === null) {
    return (
      <p role="alert" data-testid="billing-error">
        {m.error}
      </p>
    );
  }

  const subscription = data.subscription;
  const banner = subscription === null ? null : bannerView(m, subscription.banner, locale);
  const usage = data.usage;
  const periodEnd = subscription === null ? null : (subscription.trialEndsAt ?? subscription.currentPeriodEnd);
  const currentPlan = data.plans.find((plan) => plan.current);
  const pending = latest?.status === "PENDING";
  const addOnOptions = addOns.addOns.filter((addOn) => addOn.state === "AVAILABLE" || addOn.state === "REQUESTED");

  return (
    <div className="space-y-6" data-testid="billing">
      {banner !== null && (
        <section
          role="status"
          data-testid="billing-banner"
          data-kind={banner.kind}
          data-tone={banner.tone}
          className={`rounded-2xl border p-4 text-sm ${BANNER_CLASS[banner.tone]}`}
        >
          <p className="font-semibold">{banner.text}</p>
          {banner.detail !== null && <p className="mt-1 text-muted">{banner.detail}</p>}
        </section>
      )}

      {notice !== null && (
        <p
          role={notice.kind === "error" ? "alert" : "status"}
          data-testid="billing-notice"
          data-kind={notice.kind}
          className="rounded-lg border border-line bg-surface px-4 py-3 text-sm"
        >
          {notice.text}
        </p>
      )}

      {latest !== null && (
        <p role="status" data-testid="plan-request-status" data-status={latest.status} className="rounded-2xl border border-line bg-surface p-4 text-sm">
          {latest.status === "REJECTED"
            ? fillTemplate(t["status.REJECTED"], { reason: latest.decisionReason ?? "-" })
            : t[`status.${latest.status}`]}
        </p>
      )}

      <section className={CARD_CLASS} data-testid="billing-current">
        <h2 className="text-lg font-semibold">{m["current.title"]}</h2>
        {subscription === null ? (
          <p className="text-sm">{m["current.none"]}</p>
        ) : (
          <>
            <p className="text-sm">
              <StatusPill
                data-testid="billing-status"
                className="mr-2"
                tone={subscription.status === "ACTIVE" ? "success" : subscription.status === "EXPIRED" ? "danger" : "info"}
              >
                {m[`status.${subscription.status}`]}
              </StatusPill>
              {fillTemplate(m["current.plan"], { plan: currentPlan?.name ?? subscription.planCode })}
            </p>
            {periodEnd !== null && (
              <p className="text-sm text-muted">{fillTemplate(m["current.until"], { date: formatDate(periodEnd, locale) })}</p>
            )}
          </>
        )}
      </section>

      {usage !== null && (
        <section className={CARD_CLASS} data-testid="billing-usage">
          <h2 className="text-lg font-semibold">{m["usage.title"]}</h2>
          <p className="text-sm" data-testid="usage-vehicles">
            {fillTemplate(m["usage.vehicles"], { used: usage.vehicles.used, max: usage.vehicles.max })}
          </p>
          <p className="text-sm" data-testid="usage-users">
            {usage.users.max === null
              ? fillTemplate(m["usage.usersNoLimit"], { used: usage.users.used })
              : fillTemplate(m["usage.users"], { used: usage.users.used, max: usage.users.max })}
          </p>
          <h3 className="pt-2 text-sm font-semibold">{m["features.title"]}</h3>
          {data.features.length === 0 ? (
            <p className="text-sm text-muted">{m["features.none"]}</p>
          ) : (
            <ul className="flex flex-wrap gap-2" data-testid="billing-features">
              {data.features.map((feature) => (
                <li key={feature} className="rounded-full border border-line px-3 py-1 text-xs">
                  {featureLabel(m, feature)}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <section className="space-y-3" aria-labelledby="billing-plans-title">
        <h2 id="billing-plans-title" className="text-lg font-semibold">
          {m["plans.title"]}
        </h2>
        <ul className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
          {data.plans.map((plan) => {
            const action = planActionFor(plan, subscription === null ? null : subscription.status);
            return (
              <li key={plan.code} data-testid={`plan-${plan.code}`} data-current={plan.current} className={CARD_CLASS}>
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-semibold">{plan.name}</h3>
                  {plan.current && (
                    <span className="rounded-full border border-line px-2.5 py-1 text-xs font-medium">{m["plans.current"]}</span>
                  )}
                </div>
                <p className="text-lg font-bold" data-testid={`plan-price-${plan.code}`}>
                  {planPriceLabel(m, plan, locale)}
                </p>
                <ul className="space-y-1 text-sm text-muted">
                  <li>{fillTemplate(m["plans.maxVehicles"], { count: plan.maxVehicles })}</li>
                  <li>
                    {plan.maxUsers === null ? m["plans.noUserLimit"] : fillTemplate(m["plans.maxUsers"], { count: plan.maxUsers })}
                  </li>
                  {Object.entries(plan.features)
                    .filter(([, included]) => included)
                    .map(([feature]) => (
                      <li key={feature}>✓ {featureLabel(m, feature)}</li>
                    ))}
                </ul>
                {action === "choose" || action === "renew" ? (
                  <button
                    type="button"
                    data-testid={`plan-action-${plan.code}`}
                    className={PRIMARY_BUTTON}
                    disabled={busy !== null || pending}
                    onClick={() => setDraft({ planCode: plan.code, planName: plan.name, addOns: [] })}
                  >
                    {action === "renew" ? m["plans.renew"] : m["plans.choose"]}
                  </button>
                ) : null}
                {action === "contact" ? (
                  <button
                    type="button"
                    data-testid="enterprise-contact"
                    className={BUTTON}
                    onClick={() => openRequest({ kind: "ENTERPRISE" })}
                  >
                    {m["plans.contact"]}
                  </button>
                ) : null}
              </li>
            );
          })}
        </ul>
      </section>

      <section className="space-y-3" aria-labelledby="billing-addons-title">
        <h2 id="billing-addons-title" className="text-lg font-semibold">
          {m["addons.title"]}
        </h2>
        <ul className="grid gap-4 md:grid-cols-2">
          {addOns.addOns.map((addOn) => {
            const flags = addOnActions(addOn, false);
            const requested = pending && latest.addOns.includes(addOn.code);
            const shown = requested ? "REQUESTED" : addOn.state;
            const requestable = !pending && (addOn.state === "AVAILABLE" || addOn.state === "REQUESTED");
            return (
              <li key={addOn.code} data-testid={`addon-${addOn.code}`} className={CARD_CLASS}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-semibold">{addOn.name}</h3>
                  <span
                    data-testid={`addon-state-${addOn.code}`}
                    data-state={shown}
                    className="rounded-full border border-line px-2.5 py-1 text-xs font-medium"
                  >
                    {addOnStateLabel(m, shown)}
                  </span>
                </div>
                <p className="text-sm font-semibold">
                  {fillTemplate(m["addons.price"], { price: formatMinor(addOn.monthlyPriceMinor, addOn.currency, locale) })}
                </p>
                {addOn.activeUntil !== null && (
                  <p className="text-sm text-muted">{fillTemplate(m["addons.until"], { date: formatDate(addOn.activeUntil, locale) })}</p>
                )}
                <div className="flex flex-wrap gap-2">
                  {requestable && (
                    <button
                      type="button"
                      data-testid={`addon-request-${addOn.code}`}
                      className={BUTTON}
                      onClick={() => setDraft({ planCode: null, planName: null, addOns: [addOn.code] })}
                    >
                      {m["addons.request"]}
                    </button>
                  )}
                  {flags.deactivate && (
                    <button
                      type="button"
                      data-testid={`addon-deactivate-${addOn.code}`}
                      className={BUTTON}
                      disabled={busy !== null}
                      onClick={() => void deactivate(addOn.code)}
                    >
                      {m["addons.deactivate"]}
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </section>

      {draft !== null && !pending && (
        <PlanRequestForm
          key={`${draft.planCode}-${draft.addOns.join()}`}
          t={t}
          draft={draft}
          options={addOnOptions.filter((option) => {
            const plan = data.plans.find((entry) => entry.code === draft.planCode);
            const feature = option.code === "API_ACCESS" ? "apiAccess" : option.code.toLowerCase();
            return plan?.features[feature] !== true;
          })}
          busy={busy !== null}
          onSubmit={(body) => void sendPlanRequest(body)}
          onCancel={() => setDraft(null)}
        />
      )}

      {target !== null && (
        <form onSubmit={(event) => void submitRequest(event)} data-testid="request-form" className={CARD_CLASS}>
          <h2 className="text-lg font-semibold">
            {m["request.enterpriseTitle"]}
          </h2>
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium">{m["request.name"]}</span>
            <input
              required
              minLength={2}
              maxLength={120}
              value={contactName}
              onChange={(event) => setContactName(event.target.value)}
              data-testid="request-name"
              className={FIELD_CLASS}
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium">{m["request.phone"]}</span>
            <input
              required
              type="tel"
              inputMode="tel"
              value={contactPhone}
              onChange={(event) => setContactPhone(event.target.value)}
              data-testid="request-phone"
              className={FIELD_CLASS}
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium">{m["request.note"]}</span>
            <textarea
              maxLength={1000}
              rows={3}
              value={note}
              onChange={(event) => setNote(event.target.value)}
              data-testid="request-note"
              className="rounded-lg border border-line bg-bg px-3 py-2 text-sm text-ink focus:outline-none focus:ring-2 focus:ring-accent"
            />
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="submit" data-testid="request-submit" className={PRIMARY_BUTTON} disabled={busy !== null}>
              {m["request.submit"]}
            </button>
            <button type="button" className={BUTTON} onClick={() => setTarget(null)}>
              {m["request.cancel"]}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
