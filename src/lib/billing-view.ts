import { fillTemplate } from "@/lib/i18n/auth-messages";
import type { BillingMessageKey, BillingMessages } from "@/lib/i18n/billing-messages";
import type { AppLocale } from "@/lib/i18n/locales";

// ───── Shapes of the billing API responses (money is a string of minor units) ─────

export type SubscriptionStatusJson = "TRIAL" | "ACTIVE" | "EXPIRED";

export type BannerJson =
  | { kind: "none" }
  | { kind: "trial"; daysLeft: number }
  | { kind: "expired"; endedAt: string | null };

export interface SubscriptionJson {
  planCode: string;
  status: SubscriptionStatusJson;
  readOnly: boolean;
  trialEndsAt: string | null;
  currentPeriodEnd: string;
  daysLeft: number | null;
  banner: BannerJson;
}

export interface UsageJson {
  vehicles: { used: number; max: number };
  users: { used: number; max: number | null };
}

export interface PlanJson {
  code: string;
  name: string;
  maxVehicles: number;
  maxUsers: number | null;
  monthlyPriceMinor: string;
  currency: string;
  features: Record<string, boolean>;
  selfServe: boolean;
  current: boolean;
}

export interface SubscriptionResponse {
  subscription: SubscriptionJson | null;
  usage: UsageJson | null;
  features: string[];
  plans: PlanJson[];
  stubActivation: boolean;
}

export type AddOnStateJson = "INCLUDED" | "ACTIVE" | "REQUESTED" | "AVAILABLE";

export interface AddOnJson {
  code: string;
  name: string;
  monthlyPriceMinor: string;
  currency: string;
  state: AddOnStateJson;
  activeUntil: string | null;
}

export interface AddOnsResponse {
  addOns: AddOnJson[];
  stubActivation: boolean;
}

// ───── Formatting ─────

/** Money is stored in minor units with 2 decimals (tiyin, cents) for every supported currency. */
export const MINOR_SCALE = 100n;

const LOCALE_TAG: Record<AppLocale, string> = { uz: "uz-UZ", ru: "ru-RU", en: "en-US" };

/** "29000000" + "UZS" -> "290,000 UZS". Returns "" for a value that is not an integer string. */
export function formatMinor(minor: string, currency: string, locale: AppLocale): string {
  if (!/^-?\d+$/.test(minor)) return "";
  const value = BigInt(minor);
  const negative = value < 0n;
  const absolute = negative ? -value : value;
  const tag = LOCALE_TAG[locale];
  const grouped = new Intl.NumberFormat(tag).format(absolute / MINOR_SCALE);
  const fraction = absolute % MINOR_SCALE;
  const decimal = new Intl.NumberFormat(tag).formatToParts(1.1).find((part) => part.type === "decimal")?.value ?? ".";
  const fractionText = fraction === 0n ? "" : `${decimal}${fraction.toString().padStart(2, "0")}`;
  return `${negative ? "-" : ""}${grouped}${fractionText} ${currency}`;
}

export function formatDate(iso: string, locale: AppLocale): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat(LOCALE_TAG[locale], { dateStyle: "medium", timeZone: "UTC" }).format(date);
}

// ───── View decisions (pure, tested) ─────

export type BannerTone = "info" | "warning" | "danger";

export interface BannerView {
  tone: BannerTone;
  kind: "trial" | "expired";
  text: string;
  detail: string | null;
}

/** The last 3 trial days are shown as a warning. */
export const TRIAL_WARNING_DAYS = 3;

export function bannerView(m: BillingMessages, banner: BannerJson, locale: AppLocale): BannerView | null {
  if (banner.kind === "none") return null;
  if (banner.kind === "trial") {
    return {
      tone: banner.daysLeft <= TRIAL_WARNING_DAYS ? "warning" : "info",
      kind: "trial",
      text: fillTemplate(m["banner.trial"], { days: banner.daysLeft }),
      detail: null,
    };
  }
  const endedAt = banner.endedAt === null ? "" : formatDate(banner.endedAt, locale);
  return {
    tone: "danger",
    kind: "expired",
    text: m["banner.expired"],
    detail: endedAt === "" ? null : fillTemplate(m["banner.endedAt"], { date: endedAt }),
  };
}

export function planPriceLabel(m: BillingMessages, plan: PlanJson, locale: AppLocale): string {
  if (plan.code === "TRIAL") return m["plans.trialPrice"];
  if (plan.code === "ENTERPRISE") return m["plans.byAgreement"];
  return fillTemplate(m["plans.price"], { price: formatMinor(plan.monthlyPriceMinor, plan.currency, locale) });
}

export type PlanAction = "choose" | "renew" | "contact" | "none";

export function planActionFor(plan: PlanJson, status: SubscriptionStatusJson | null): PlanAction {
  if (plan.code === "ENTERPRISE") return "contact";
  if (!plan.selfServe) return "none";
  if (plan.current && status === "ACTIVE") return "renew";
  return "choose";
}

export interface AddOnActionFlags {
  request: boolean;
  activate: boolean;
  deactivate: boolean;
}

/** Test activation is offered only when the server says the stub is on. Requests are always possible while available. */
export function addOnActions(addOn: AddOnJson, stubActivation: boolean): AddOnActionFlags {
  return {
    request: addOn.state === "AVAILABLE",
    activate: stubActivation && (addOn.state === "AVAILABLE" || addOn.state === "REQUESTED"),
    deactivate: addOn.state === "ACTIVE",
  };
}

function isMessageKey(m: BillingMessages, key: string): key is BillingMessageKey {
  return key in m;
}

export function featureLabel(m: BillingMessages, feature: string): string {
  const key = `feature.${feature}`;
  return isMessageKey(m, key) ? m[key] : feature;
}

export function addOnStateLabel(m: BillingMessages, state: AddOnStateJson): string {
  return m[`addons.state.${state}`];
}

/** Maps an API error body to a translated message; unknown or malformed bodies give the generic error. */
export function errorText(m: BillingMessages, body: unknown): string {
  if (typeof body !== "object" || body === null || !("error" in body)) return m.error;
  const error = body.error;
  if (typeof error !== "object" || error === null || !("code" in error) || typeof error.code !== "string") return m.error;
  const key = `apiError.${error.code}`;
  return isMessageKey(m, key) ? m[key] : m.error;
}