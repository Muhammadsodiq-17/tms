"use client";

import { useState, type FormEvent } from "react";
import { fillTemplate, type AuthMessageKey } from "@/lib/i18n/auth-messages";
import type { AppLocale } from "@/lib/i18n/locales";
import { formatPhone, normalizePhone } from "@/lib/phone";
import { useHydrated } from "@/lib/use-hydrated";
import { codeStepKey, readBotUrl } from "./bot-url";

type Step = "phone" | "code" | "signup";
type Messages = Readonly<Record<AuthMessageKey, string>>;

interface LoginFormProps {
  messages: Messages;
  locale: AppLocale;
  inviteToken: string | null;
  nextPath: string;
}

interface ApiFailure {
  code: string;
  attemptsLeft?: number;
  retryAfterSeconds?: number;
}

type ApiResult = { ok: true; data: Record<string, unknown> } | { ok: false; failure: ApiFailure };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function postJson(url: string, body: unknown): Promise<ApiResult> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    return { ok: false, failure: { code: "NETWORK" } };
  }

  let data: unknown = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  if (response.ok && isRecord(data)) return { ok: true, data };

  const error = isRecord(data) && isRecord(data.error) ? data.error : null;
  const failure: ApiFailure = { code: typeof error?.code === "string" ? error.code : "GENERIC" };
  if (typeof error?.attemptsLeft === "number") failure.attemptsLeft = error.attemptsLeft;
  if (typeof error?.retryAfterSeconds === "number") failure.retryAfterSeconds = error.retryAfterSeconds;
  return { ok: false, failure };
}

const INPUT_CLASS =
  "h-11 w-full rounded-lg border border-line bg-surface px-3 text-base text-ink placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-accent";
const BUTTON_CLASS =
  "h-11 w-full rounded-lg bg-accent font-semibold text-accent-ink hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-60";
const LINK_BUTTON_CLASS = "text-sm text-muted underline underline-offset-2 hover:text-ink";

export function LoginForm({ messages, locale, inviteToken, nextPath }: LoginFormProps) {
  const hydrated = useHydrated();
  const [step, setStep] = useState<Step>("phone");
  const [phoneInput, setPhoneInput] = useState("");
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [botUrl, setBotUrl] = useState<string | null>(null);
  const [companyName, setCompanyName] = useState("");
  const [fullName, setFullName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  function text(key: AuthMessageKey, params?: Readonly<Record<string, string | number>>): string {
    return fillTemplate(messages[key], params);
  }

  function showFailure(failure: ApiFailure): void {
    const key = `error.${failure.code}`;
    const template = Object.hasOwn(messages, key)
      ? (messages as Readonly<Record<string, string>>)[key]
      : messages["error.GENERIC"];
    setError(fillTemplate(template, { left: failure.attemptsLeft ?? 0, seconds: failure.retryAfterSeconds ?? 60 }));
  }

  async function submitPhone(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setError(null);
    const normalized = normalizePhone(phoneInput);
    if (normalized === null) {
      setError(text("login.phone.invalid"));
      return;
    }
    setPending(true);
    const result = await postJson("/api/auth/request-otp", { phone: normalized });
    setPending(false);
    if (!result.ok) {
      showFailure(result.failure);
      return;
    }
    setPhone(normalized);
    setBotUrl(readBotUrl(result.data));
    setCode("");
    setStep("code");
  }

  async function submitCode(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setError(null);
    if (!/^[0-9]{6}$/.test(code)) {
      setError(text("error.VALIDATION_FAILED"));
      return;
    }
    setPending(true);
    const result = await postJson("/api/auth/verify-otp", inviteToken === null ? { phone, code } : { phone, code, inviteToken });
    if (!result.ok) {
      setPending(false);
      showFailure(result.failure);
      return;
    }
    if (result.data.status === "AUTHENTICATED") {
      window.location.assign(nextPath);
      return;
    }
    setPending(false);
    if (result.data.status === "SIGNUP_REQUIRED") {
      setStep("signup");
      return;
    }
    setError(text("error.GENERIC"));
  }

  async function submitSignup(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setError(null);
    setPending(true);
    const result = await postJson("/api/company", { companyName: companyName.trim(), fullName: fullName.trim(), locale });
    if (!result.ok) {
      setPending(false);
      showFailure(result.failure);
      if (result.failure.code === "SIGNUP_TICKET_INVALID") setStep("phone");
      return;
    }
    if (result.data.status === "AUTHENTICATED") {
      window.location.assign(nextPath);
      return;
    }
    setPending(false);
    setError(text("error.GENERIC"));
  }

  return (
    <div
      data-testid="login-form"
      data-ready={hydrated ? "true" : "false"}
      data-step={step}
      data-next-path={nextPath}
      className="space-y-4"
    >
      {step === "phone" ? (
        <form onSubmit={(event) => void submitPhone(event)} noValidate className="space-y-4">
          <div className="space-y-1">
            <label htmlFor="phone" className="text-sm font-medium">
              {text("login.phone.label")}
            </label>
            <input
              id="phone"
              data-testid="phone-input"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              placeholder={text("login.phone.hint")}
              value={phoneInput}
              onChange={(event) => setPhoneInput(event.target.value)}
              className={INPUT_CLASS}
            />
          </div>
          <button type="submit" data-testid="send-code" disabled={pending} className={BUTTON_CLASS}>
            {pending ? text("login.sending") : text("login.send")}
          </button>
        </form>
      ) : null}

      {step === "code" ? (
        <form onSubmit={(event) => void submitCode(event)} noValidate className="space-y-4">
          <p data-testid="code-sent" className="text-sm text-muted">
            {text(codeStepKey(botUrl), { phone: formatPhone(phone) })}
          </p>
          {botUrl === null ? null : (
            <div className="space-y-2 rounded-lg border border-line bg-bg px-3 py-3 text-sm">
              <ol className="list-decimal space-y-1 pl-5 text-muted">
                <li>{text("login.bot.step1")}</li>
                <li>{text("login.bot.step2")}</li>
                <li>{text("login.bot.step3")}</li>
              </ol>
              <a
                data-testid="open-bot"
                href={botUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-block font-semibold text-ink underline underline-offset-2"
              >
                {text("login.bot.open")}
              </a>
            </div>
          )}
          <div className="space-y-1">
            <label htmlFor="code" className="text-sm font-medium">
              {text("login.code.label")}
            </label>
            <input
              id="code"
              data-testid="code-input"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              placeholder="000000"
              value={code}
              onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
              className={`${INPUT_CLASS} tracking-widest`}
            />
          </div>
          <button type="submit" data-testid="verify-code" disabled={pending} className={BUTTON_CLASS}>
            {pending ? text("login.verifying") : text("login.verify")}
          </button>
          <button
            type="button"
            data-testid="change-phone"
            className={LINK_BUTTON_CLASS}
            onClick={() => {
              setError(null);
              setStep("phone");
            }}
          >
            {text("login.changePhone")}
          </button>
        </form>
      ) : null}

      {step === "signup" ? (
        <form onSubmit={(event) => void submitSignup(event)} noValidate className="space-y-4">
          <div>
            <h2 className="text-lg font-semibold">{text("signup.title")}</h2>
            <p className="mt-1 text-sm text-muted">{text("signup.subtitle")}</p>
          </div>
          <div className="space-y-1">
            <label htmlFor="company" className="text-sm font-medium">
              {text("signup.company")}
            </label>
            <input
              id="company"
              data-testid="company-input"
              type="text"
              autoComplete="organization"
              maxLength={120}
              value={companyName}
              onChange={(event) => setCompanyName(event.target.value)}
              className={INPUT_CLASS}
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="full-name" className="text-sm font-medium">
              {text("signup.name")}
            </label>
            <input
              id="full-name"
              data-testid="name-input"
              type="text"
              autoComplete="name"
              maxLength={120}
              value={fullName}
              onChange={(event) => setFullName(event.target.value)}
              className={INPUT_CLASS}
            />
          </div>
          <button type="submit" data-testid="create-company" disabled={pending} className={BUTTON_CLASS}>
            {pending ? text("signup.submitting") : text("signup.submit")}
          </button>
        </form>
      ) : null}

      {error === null ? null : (
        <p
          role="alert"
          data-testid="form-error"
          className="rounded-lg border border-line bg-bg px-3 py-2 text-sm text-ink"
        >
          {error}
        </p>
      )}
    </div>
  );
}