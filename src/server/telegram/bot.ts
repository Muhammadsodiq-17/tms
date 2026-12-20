import type { OrderStatus } from "@prisma/client";
import { nextTarget, type DriverTarget } from "@/lib/driver/sharing";
import { gpsMessages } from "@/lib/i18n/gps-messages";
import type { AppLocale } from "@/lib/i18n/locales";
import { normalizePhone } from "@/lib/phone";
import { issueOtp } from "@/server/auth/otp";
import { checkBotOtpPhone } from "@/server/auth/rate-limit";
import { hashToken } from "@/server/auth/session";
import { activeOrder, type DriverActor } from "@/server/driver/handlers";
import { botText, type BotKey } from "./bot-messages";
import { CODE_PATTERN } from "./code";
import type { TelegramDeps } from "./ports";
import type { IncomingContact, IncomingMessage, SendOptions } from "./provider";

const COMMAND_TARGET = new Map<string, DriverTarget>([
  ["loading", "LOADING"],
  ["transit", "IN_TRANSIT"],
  ["delivered", "DELIVERED"],
]);

export function parseMessage(text: string): { command: string | null; arg: string } {
  const trimmed = text.trim();
  if (!trimmed.startsWith("/")) return { command: null, arg: trimmed };
  const [head = "", ...rest] = trimmed.slice(1).split(/\s+/);
  return { command: head.split("@")[0].toLowerCase(), arg: rest.join(" ").trim() };
}

async function reply(deps: TelegramDeps, chatId: string, text: string, options?: SendOptions): Promise<void> {
  try {
    await deps.telegram.send(chatId, text, options);
  } catch {
    // A failed reply must not turn into a webhook error and a retry storm.
  }
}

async function linkChat(deps: TelegramDeps, chatId: string, code: string): Promise<void> {
  if (!CODE_PATTERN.test(code)) return reply(deps, chatId, botText("uz", "invalidCode"));
  const claimed = await deps.repo.claim(hashToken(code), chatId, deps.now());
  if (!claimed.ok) return reply(deps, chatId, botText("uz", "invalidCode"));
  const user = await deps.users.findById(claimed.userId);
  return reply(deps, chatId, botText(user === null ? "uz" : user.locale, "linked"));
}

/**
 * Telegram sends numbers in international form, sometimes without "+". The "+" is added before
 * normalizing, so a foreign 9-digit number is never read as a local Uzbek one.
 */
export function telegramPhone(input: string): string | null {
  const text = input.trim();
  const international = text.startsWith("+") ? text : `+${text}`;
  const phone = normalizePhone(international);
  return phone !== null && phone === `+${international.replace(/\D/g, "")}` ? phone : null;
}

/** Chosen by the chat's own link, never by a shared phone, so it reveals nothing about that phone. */
async function chatLocale(deps: TelegramDeps, chatId: string): Promise<AppLocale> {
  const links = await deps.repo.linksByChat(chatId);
  if (links.length !== 1) return "uz";
  return (await deps.users.findById(links[0].userId))?.locale ?? "uz";
}

async function promptContact(deps: TelegramDeps, chatId: string): Promise<void> {
  const locale = await chatLocale(deps, chatId);
  return reply(deps, chatId, botText(locale, "loginPrompt"), {
    replyMarkup: {
      keyboard: [[{ text: botText(locale, "loginShare"), request_contact: true }]],
      one_time_keyboard: true,
      resize_keyboard: true,
    },
  });
}

async function handleContact(deps: TelegramDeps, message: IncomingMessage, contact: IncomingContact): Promise<void> {
  const login = deps.login;
  if (login === undefined) return;
  const { chatId, fromId } = message;
  const locale = await chatLocale(deps, chatId);
  // Only the sender's own contact, in their own private chat: a forwarded contact proves nothing.
  if (fromId === undefined || contact.userId !== fromId || chatId !== fromId) {
    return reply(deps, chatId, botText(locale, "loginForeign"));
  }
  const phone = telegramPhone(contact.phoneNumber);
  if (phone === null) return reply(deps, chatId, botText(locale, "loginBadPhone"));

  await login.phones.save(phone, chatId, deps.now());
  await reply(deps, chatId, botText(locale, "loginSaved"), { replyMarkup: { remove_keyboard: true } });

  const limit = await checkBotOtpPhone(login.kv, phone);
  if (!limit.allowed) {
    return reply(deps, chatId, botText(locale, "loginThrottled", { seconds: limit.retryAfterSeconds }));
  }
  const code = await issueOtp(login.kv, { phone, secret: login.secret });
  const user = await login.users.findByPhone(phone);
  return reply(deps, chatId, botText(user?.locale ?? "uz", "otp", { code }));
}

/**
 * Handles one text message. The user is found through the chat link, and everything after that is scoped
 * to the company of that link. Drivers can read their active order and move it one step; nothing else.
 */
export async function handleBotMessage(deps: TelegramDeps, message: IncomingMessage): Promise<void> {
  const { chatId } = message;
  if (message.contact !== undefined) return handleContact(deps, message, message.contact);
  const { command, arg } = parseMessage(message.text);
  if (deps.login !== undefined && command === "start" && (arg === "" || arg.toLowerCase() === "login")) {
    return promptContact(deps, chatId);
  }
  if (command === null && arg === "") return;

  const code = arg.replace(/\s+/g, "").toUpperCase();
  if ((command === "start" && arg !== "") || (command === null && CODE_PATTERN.test(code))) {
    return linkChat(deps, chatId, code);
  }

  const links = await deps.repo.linksByChat(chatId);
  if (links.length === 0) return reply(deps, chatId, botText("uz", "notLinked"));
  if (links.length > 1) return reply(deps, chatId, botText("uz", "ambiguous"));
  const [link] = links;
  const user = await deps.users.findById(link.userId);
  if (user === null || user.status !== "ACTIVE" || user.companyId !== link.companyId) {
    return reply(deps, chatId, botText("uz", "notLinked"));
  }

  const locale = user.locale;
  const say = (key: BotKey, params?: Record<string, string | number>) =>
    reply(deps, chatId, botText(locale, key, params));
  const target = command === null ? undefined : COMMAND_TARGET.get(command);
  if (command !== "order" && target === undefined) return say("help");

  if (user.role !== "DRIVER") return say("driverOnly");
  if (!(await deps.engine.can(link.companyId, user.role, "ORDERS", "VIEW"))) return say("forbidden");
  const driver = await deps.drivers.findByUserId(link.companyId, user.id);
  if (driver === null) return say("driverOnly");
  const actor: DriverActor = { companyId: link.companyId, userId: user.id, driverId: driver.id };

  const order = await activeOrder(deps, actor);
  if (order === null) return say("noOrder");
  const labels = gpsMessages[locale];
  const statusLabel = (status: OrderStatus): string => labels[`status.${status}`];

  if (command === "order") {
    return say("order", {
      number: order.number,
      from: order.originCity,
      to: order.destinationCity,
      cargo: order.cargoDescription,
      kg: order.weightKg,
      status: statusLabel(order.status),
    });
  }
  if (target === undefined || nextTarget(order.status) !== target) {
    return say("notNow", { status: statusLabel(order.status) });
  }
  try {
    await deps.moveStatus(actor, order.id, target);
  } catch {
    return say("failed");
  }
  return say("moved", { number: order.number, status: statusLabel(target) });
}