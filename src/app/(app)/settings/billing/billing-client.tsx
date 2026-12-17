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

type LoadState = "loading" | "ready" | "forbidden" | "error";
type RequestTarget = { kind: "ADDON"; code: string; name: string } | { kind: "ENTERPRISE" };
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

export function BillingClient({ m, locale }: { m: BillingMessages; locale: AppLocale }) {
  const [state, setState] = useState<LoadState>("loading");
  const [data, setData] = useState<SubscriptionResponse | null>(null);
  const [addOns, setAddOns] = useState<AddOnsResponse | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [checkoutUrl, setCheckoutUrl] = useState<string | null>(null);
  const [target, setTarget] = useState<RequestTarget | null>(null);
  const [contactName, setContactName] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [note, setNote] = useState("");

  const load = useCallback(async () => {
    try {
      const [subscription, list] = await Promise.all([
        fetch("/api/billing/subscription", { cache: "no-store" }),
        fetch("/api/billing/addons", { cache: "no-store" }),
      ]);
      if (subscription.status === 403 || list.status === 403) {
        setState("forbidden");
        return;
      }
      if (!subscription.ok || !list.ok) {
        setState("error");
        return;
      }
      setData((await subscription.json()) as SubscriptionResponse);
      setAddOns((await list.json()) as AddOnsResponse);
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

  async function buyPlan(planCode: string) {
    setCheckoutUrl(null);
    const response = await post("/api/billing/subscription", { planCode }, `plan-${planCode}`);
    if (response === null) return;
    if (response.status === 202) {
      const body = (await readJson(response)) as { checkoutUrl: string | null } | null;
      setCheckoutUrl(body?.checkoutUrl ?? null);
      setNotice({ kind: "ok", text: m["plans.pending"] });
      return;
    }
    if (!response.ok) {
      setNotice({ kind: "error", text: errorText(m, await readJson(response)) });
      return;
    }
    setNotice({ kind: "ok", text: m["plans.activated"] });
    await load();
  }

  async function changeAddOn(code: string, action: "activate" | "deactivate") {
    const response = await post("/api/billing/addons", { code, action }, `addon-${code}`);
    if (response === null) return;
    if (!response.ok) {
      setNotice({ kind: "error", text: errorText(m, await readJson(response)) });
      return;
    }
    setNotice({ kind: "ok", text: action === "activate" ? m["addons.activated"] : m["addons.deactivated"] });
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
    const body = target.kind === "ADDON" ? { kind: "ADDON", code: target.code, ...common } : { kind: "ENTERPRISE", ...common };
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
          {notice.text}{" "}
          {checkoutUrl !== null && notice.kind === "ok" && (
            <a href={checkoutUrl} className="font-semibold underline underline-offset-2" rel="noopener noreferrer">
              {m["plans.openCheckout"]}
            </a>
          )}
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
                    disabled={busy !== null}
                    onClick={() => void buyPlan(plan.code)}
                  >
                    {busy === `plan-${plan.code}` ? m["plans.processing"] : action === "renew" ? m["plans.renew"] : m["plans.choose"]}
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
        {!addOns.stubActivation && <p className="text-sm text-muted">{m["addons.stubNote"]}</p>}
        <ul className="grid gap-4 md:grid-cols-2">
          {addOns.addOns.map((addOn) => {
            const flags = addOnActions(addOn, addOns.stubActivation);
            return (
              <li key={addOn.code} data-testid={`addon-${addOn.code}`} className={CARD_CLASS}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-semibold">{addOn.name}</h3>
                  <span
                    data-testid={`addon-state-${addOn.code}`}
                    data-state={addOn.state}
                    className="rounded-full border border-line px-2.5 py-1 text-xs font-medium"
                  >
                    {addOnStateLabel(m, addOn.state)}
                  </span>
                </div>
                <p className="text-sm font-semibold">
                  {fillTemplate(m["addons.price"], { price: formatMinor(addOn.monthlyPriceMinor, addOn.currency, locale) })}
                </p>
                {addOn.activeUntil !== null && (
                  <p className="text-sm text-muted">{fillTemplate(m["addons.until"], { date: formatDate(addOn.activeUntil, locale) })}</p>
                )}
                <div className="flex flex-wrap gap-2">
                  {flags.request && (
                    <button
                      type="button"
                      data-testid={`addon-request-${addOn.code}`}
                      className={BUTTON}
                      onClick={() => openRequest({ kind: "ADDON", code: addOn.code, name: addOn.name })}
                    >
                      {m["addons.request"]}
                    </button>
                  )}
                  {flags.activate && (
                    <button
                      type="button"
                      data-testid={`addon-activate-${addOn.code}`}
                      className={PRIMARY_BUTTON}
                      disabled={busy !== null}
                      onClick={() => void changeAddOn(addOn.code, "activate")}
                    >
                      {m["addons.activate"]}
                    </button>
                  )}
                  {flags.deactivate && (
                    <button
                      type="button"
                      data-testid={`addon-deactivate-${addOn.code}`}
                      className={BUTTON}
                      disabled={busy !== null}
                      onClick={() => void changeAddOn(addOn.code, "deactivate")}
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

      {target !== null && (
        <form onSubmit={(event) => void submitRequest(event)} data-testid="request-form" className={CARD_CLASS}>
          <h2 className="text-lg font-semibold">
            {target.kind === "ADDON" ? fillTemplate(m["request.addonTitle"], { name: target.name }) : m["request.enterpriseTitle"]}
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