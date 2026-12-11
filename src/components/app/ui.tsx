import Link from "next/link";
import type { ReactNode } from "react";
import { toneClass, usagePercent, type Messages, type Tone } from "@/lib/app-ui";
import { fillTemplate } from "@/lib/i18n/auth-messages";

const FIELD_CLASS =
  "h-10 rounded-lg border border-line bg-bg px-3 text-sm text-ink placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-accent";

export function Badge({ tone, children, testId }: { tone: Tone; children: ReactNode; testId?: string }) {
  return (
    <span
      data-testid={testId}
      className={`inline-flex items-center rounded-full border px-2.5 py-1 text-xs font-medium ${toneClass(tone)}`}
    >
      {children}
    </span>
  );
}

export function PageHeader({
  title,
  total,
  messages,
  action,
}: {
  title: string;
  total: number;
  messages: Messages;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
        <p className="text-sm text-muted" data-testid="total">
          {fillTemplate(messages["common.total"], { count: total })}
        </p>
      </div>
      {action}
    </div>
  );
}

export function EmptyState({ title, text, children }: { title: string; text: string; children?: ReactNode }) {
  return (
    <section
      data-testid="empty-state"
      className="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-line bg-surface px-6 py-14 text-center"
    >
      <div aria-hidden="true" className="road-line w-24" />
      <h2 className="text-xl font-semibold">{title}</h2>
      <p className="max-w-md text-sm text-muted">{text}</p>
      {children}
    </section>
  );
}

export function NoResults({ messages, resetHref }: { messages: Messages; resetHref: string }) {
  return (
    <section data-testid="no-results" className="rounded-2xl border border-line bg-surface p-8 text-center">
      <p className="text-sm text-muted">{messages["common.noResults"]}</p>
      <Link href={resetHref} className="mt-3 inline-block text-sm font-semibold underline underline-offset-2">
        {messages["common.reset"]}
      </Link>
    </section>
  );
}

export function ForbiddenNotice({ messages }: { messages: Messages }) {
  return (
    <p role="alert" data-testid="forbidden" className="rounded-2xl border border-line bg-surface p-6 text-sm">
      {messages["common.forbidden"]}
    </p>
  );
}

export function FilterBar({
  action,
  q,
  status,
  placeholder,
  messages,
  children,
}: {
  action: string;
  q: string | null;
  status: string;
  placeholder: string;
  messages: Messages;
  children?: ReactNode;
}) {
  return (
    <form
      method="get"
      action={action}
      role="search"
      data-testid="filter-bar"
      className="flex flex-wrap items-end gap-3 rounded-2xl border border-line bg-surface p-4"
    >
      <label className="flex min-w-48 flex-1 flex-col gap-1 text-sm">
        <span className="font-medium">{messages["common.search"]}</span>
        <input name="q" defaultValue={q ?? ""} placeholder={placeholder} data-testid="filter-q" className={FIELD_CLASS} />
      </label>
      {children}
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium">{messages["common.status"]}</span>
        <select name="status" defaultValue={status} data-testid="filter-status" className={FIELD_CLASS}>
          <option value="active">{messages["common.status.active"]}</option>
          <option value="archived">{messages["common.status.archived"]}</option>
          <option value="all">{messages["common.status.all"]}</option>
        </select>
      </label>
      <button type="submit" className="h-10 rounded-lg bg-accent px-4 text-sm font-semibold text-accent-ink hover:brightness-95">
        {messages["common.apply"]}
      </button>
      <Link href={action} className="flex h-10 items-center px-2 text-sm text-muted underline underline-offset-2 hover:text-ink">
        {messages["common.reset"]}
      </Link>
    </form>
  );
}

export function PlanUsageBar({
  messages,
  used,
  max,
  status,
  planName,
  trialEndsAt,
}: {
  messages: Messages;
  used: number;
  max: number;
  status: "TRIAL" | "ACTIVE" | "EXPIRED";
  planName: string;
  trialEndsAt: string | null;
}) {
  const full = used >= max;
  const expired = status === "EXPIRED";
  const blocked = full || expired;
  return (
    <section data-testid="plan-usage" className="rounded-2xl border border-line bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span className="font-semibold" data-testid="plan-usage-label">
          {fillTemplate(messages["plan.usage.vehicles"], { used, max })}
        </span>
        <span className="text-muted">
          {planName}
          {status === "TRIAL" && trialEndsAt !== null ? ` · ${fillTemplate(messages["plan.trialEnds"], { date: trialEndsAt })}` : ""}
        </span>
      </div>
      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={max}
        aria-valuenow={Math.min(used, max)}
        className="mt-3 h-2.5 overflow-hidden rounded-full bg-line"
      >
        <div className={`h-full rounded-full ${blocked ? "bg-red-600" : "bg-accent"}`} style={{ width: `${usagePercent(used, max)}%` }} />
      </div>
      {blocked ? (
        <p role="status" data-testid="plan-limit-notice" className="mt-3 text-sm">
          {expired ? messages["plan.expired"] : fillTemplate(messages["plan.limit.text"], { plan: planName, max })}{" "}
          <Link href="/settings/billing" className="font-semibold underline underline-offset-2">
            {messages["plan.upgrade"]}
          </Link>
        </p>
      ) : null}
    </section>
  );
}

export function CardList({ children }: { children: ReactNode }) {
  return <ul className="grid gap-4 md:grid-cols-2">{children}</ul>;
}

export const CARD_CLASS = "flex flex-col gap-3 rounded-2xl border border-line bg-surface p-5";
export const SELECT_CLASS = FIELD_CLASS;
export function UpgradeNotice({ messages, text }: { messages: Messages; text: string }) {
  return (
    <section data-testid="upgrade-notice" className="rounded-2xl border border-line bg-surface p-8 text-center">
      <h2 className="text-xl font-semibold">{messages["addon.title"]}</h2>
      <p className="mt-2 text-sm text-muted">{text}</p>
      <Link href="/settings/billing" className="mt-4 inline-block text-sm font-semibold underline underline-offset-2">
        {messages["plan.upgrade"]}
      </Link>
    </section>
  );
}