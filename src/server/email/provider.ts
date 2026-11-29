import type { AppLocale } from "@/lib/i18n/locales";

export type EmailTemplate = "STAFF_INVITE";

export interface EmailMessage {
  to: string;
  template: EmailTemplate;
  locale: AppLocale;
  params: Readonly<Record<string, string>>;
}

export type EmailSendResult = { ok: true } | { ok: false; reason: string };

export interface EmailProvider {
  readonly name: "stub" | "live";
  send(message: EmailMessage): Promise<EmailSendResult>;
}