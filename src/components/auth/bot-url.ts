import type { AuthMessageKey } from "@/lib/i18n/auth-messages";

/** The bot link from the request-otp response. Anything but a https://t.me/ link is ignored. */
export function readBotUrl(data: Readonly<Record<string, unknown>>): string | null {
  const value = data.botUrl;
  return typeof value === "string" && value.startsWith("https://t.me/") ? value : null;
}

/** With a bot link the code may not have been delivered yet, so the text must not say it was sent. */
export function codeStepKey(botUrl: string | null): AuthMessageKey {
  return botUrl === null ? "login.code.sent" : "login.code.enter";
}
