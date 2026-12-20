import { selectProvider } from "@/server/integrations/registry";
import type { UserRepo } from "@/server/ports";
import { botText } from "@/server/telegram/bot-messages";
import type { TelegramPhoneRepo } from "@/server/telegram/phones";
import type { TelegramProvider } from "@/server/telegram/provider";
import type { SmsProvider, SmsSendResult } from "./sms-provider";

export type OtpChannel = "sms" | "telegram";

export interface OtpSender {
  readonly name: OtpChannel;
  /** Public deep link to the bot; null on the sms channel. */
  readonly botUrl: string | null;
  send(phone: string, code: string): Promise<SmsSendResult>;
}

export function createSmsOtpSender(sms: SmsProvider): OtpSender {
  return { name: "sms", botUrl: null, send: (phone, code) => sms.sendOtp(phone, code) };
}

export interface TelegramOtpSenderOptions {
  phones: TelegramPhoneRepo;
  users: Pick<UserRepo, "findByPhone">;
  telegram: Pick<TelegramProvider, "send">;
  botUsername: string;
  /** Clock for the 90-day contact check. Production passes one; without it no age check is made (tests only). */
  now?: (() => Date) | undefined;
}

/** Always reports success, so the caller cannot tell whether a chat was found. Never logs the code. */
export function createTelegramOtpSender(options: TelegramOtpSenderOptions): OtpSender {
  const { phones, users, telegram } = options;
  return {
    name: "telegram",
    botUrl: `https://t.me/${options.botUsername}?start=login`,
    async send(phone, code) {
      try {
        // The same lookups whether or not a chat is found. Only the send itself differs in time.
        const [shared, user] = await Promise.all([phones.chatByPhone(phone, options.now?.()), users.findByPhone(phone)]);
        const linked =
          user !== null && user.status === "ACTIVE" && user.companyId !== null
            ? await phones.linkedChat(user.companyId, user.id)
            : null;
        const chatId = shared ?? linked;
        if (chatId !== null) await telegram.send(chatId, botText(user?.locale ?? "uz", "otp", { code }));
      } catch {
        // Neutral on purpose.
      }
      return { ok: true };
    },
  };
}

export function createOtpSender(
  channel: OtpChannel,
  factories: { sms: () => OtpSender; telegram: () => OtpSender },
): OtpSender {
  // selectProvider only knows "stub" and "live": "live" picks the telegram factory here.
  return selectProvider<OtpSender>(channel === "telegram" ? "live" : "stub", {
    stub: factories.sms,
    live: factories.telegram,
  });
}
