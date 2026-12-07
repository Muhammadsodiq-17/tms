import type { NotificationChannel } from "@prisma/client";
import type { UserRecord } from "@/server/ports";
import { EVENT_DEFS, eventData, isRecipient, orderIdOf, type AnyEvent } from "./events";
import type { NotifyDeps, PushTargetRecord } from "./ports";
import { resolveChannels } from "./preferences";
import { renderCustomer, renderStaff, type Text } from "./templates";

export type DeliveryResult = "SENT" | "FAILED" | "RATE_LIMITED";

export interface Delivery {
  channel: NotificationChannel;
  /** Null for the customer SMS. */
  userId: string | null;
  customer: boolean;
  result: DeliveryResult;
}

export interface DispatchResult {
  deliveries: Delivery[];
}

const EXTERNAL: ReadonlySet<NotificationChannel> = new Set<NotificationChannel>(["PUSH", "TELEGRAM", "EMAIL", "SMS"]);
const PHONE = /^\+[1-9]\d{8,14}$/;

/** When the limiter itself fails, external sends are blocked (SMS costs money). */
async function allowed(deps: NotifyDeps, key: string): Promise<boolean> {
  try {
    return await deps.limiter.hit(key);
  } catch {
    return false;
  }
}

async function sendSms(
  deps: NotifyDeps,
  companyId: string,
  userId: string | null,
  phone: string,
  templateKey: string,
  text: string,
): Promise<"SENT" | "FAILED"> {
  const base = { userId, toPhone: phone, templateKey, provider: deps.sms.name };
  try {
    const sent = await deps.sms.send(phone, text);
    await deps.repo.logSms(companyId, {
      ...base,
      status: "SENT",
      providerMessageId: sent.providerMessageId,
      errorMessage: null,
      sentAt: deps.now(),
    });
    return "SENT";
  } catch {
    await deps.repo.logSms(companyId, {
      ...base,
      status: "FAILED",
      providerMessageId: null,
      errorMessage: "SEND_FAILED",
      sentAt: null,
    });
    return "FAILED";
  }
}

interface Target {
  user: UserRecord;
  text: Text;
  pushTargets: PushTargetRecord[];
  chatId: string | null;
}

async function deliver(
  deps: NotifyDeps,
  event: AnyEvent,
  target: Target,
  channel: NotificationChannel,
): Promise<"SENT" | "FAILED"> {
  const { user, text } = target;
  try {
    switch (channel) {
      case "IN_APP":
        await deps.repo.create(event.companyId, {
          userId: user.id,
          type: event.type,
          title: text.title,
          body: text.body,
          data: eventData(event),
          now: deps.now(),
        });
        return "SENT";
      case "EMAIL":
        if (user.email === null) return "FAILED";
        await deps.email.send({ to: user.email, subject: text.title, text: text.body });
        return "SENT";
      case "SMS":
        if (user.phone === null) return "FAILED";
        return await sendSms(deps, event.companyId, user.id, user.phone, event.type, text.body);
      case "PUSH": {
        let sent = false;
        for (const subscription of target.pushTargets) {
          const result = await deps.push.send(subscription, { title: text.title, body: text.body, url: null });
          if (result === "SENT") sent = true;
          if (result === "GONE") await deps.repo.removePushSubscriptionById(event.companyId, subscription.id);
        }
        return sent ? "SENT" : "FAILED";
      }
      case "TELEGRAM":
        if (target.chatId === null) return "FAILED";
        await deps.telegram.send(target.chatId, `${text.title}\n${text.body}`);
        return "SENT";
    }
  } catch {
    return "FAILED";
  }
}

async function sendCustomer(deps: NotifyDeps, event: AnyEvent, orderId: string): Promise<Delivery | null> {
  if (!EVENT_DEFS[event.type].customerSms || event.customer === undefined) return null;
  const text = renderCustomer(event, event.customer.locale);
  if (text === null) return null;
  const delivery = (result: DeliveryResult): Delivery => ({ channel: "SMS", userId: null, customer: true, result });
  const { phone } = event.customer;

  if (!PHONE.test(phone)) {
    await deps.repo.logSms(event.companyId, {
      userId: null,
      toPhone: phone.slice(0, 32),
      templateKey: `${event.type}:customer`,
      status: "FAILED",
      provider: deps.sms.name,
      providerMessageId: null,
      errorMessage: "INVALID_PHONE",
      sentAt: null,
    });
    return delivery("FAILED");
  }
  if (!(await allowed(deps, `${event.companyId}:${orderId}:SMS:customer`))) return delivery("RATE_LIMITED");
  return delivery(await sendSms(deps, event.companyId, null, phone, `${event.type}:customer`, text));
}

/**
 * Sends an event to every recipient of the event's company over the channels they enabled,
 * and the customer SMS when the event carries a customer. One failing channel never blocks the others.
 */
export async function dispatchEvent(deps: NotifyDeps, event: AnyEvent): Promise<DispatchResult> {
  const definition = EVENT_DEFS[event.type];
  const orderId = orderIdOf(event);
  const deliveries: Delivery[] = [];

  const users = await deps.users.listByCompany(event.companyId);
  for (const user of users) {
    if (!isRecipient(event, user)) continue;
    // The permission matrix decides who may see this kind of event.
    if (!(await deps.engine.can(event.companyId, user.role, definition.area, "VIEW"))) continue;

    const [prefs, pushTargets, chatId] = await Promise.all([
      deps.repo.preferences(event.companyId, user.id),
      deps.repo.pushSubscriptions(event.companyId, user.id),
      deps.repo.telegramChat(event.companyId, user.id),
    ]);
    const channels = resolveChannels(prefs, {
      push: pushTargets.length > 0,
      telegram: chatId !== null,
      sms: user.phone !== null,
      email: user.email !== null,
    });
    const target: Target = { user, text: renderStaff(event, user.locale), pushTargets, chatId };

    for (const channel of channels) {
      const limited =
        orderId !== null &&
        EXTERNAL.has(channel) &&
        !(await allowed(deps, `${event.companyId}:${orderId}:${channel}:${user.id}`));
      const result: DeliveryResult = limited ? "RATE_LIMITED" : await deliver(deps, event, target, channel);
      deliveries.push({ channel, userId: user.id, customer: false, result });
    }
  }

  if (orderId !== null) {
    const customer = await sendCustomer(deps, event, orderId);
    if (customer !== null) deliveries.push(customer);
  }
  return { deliveries };
}
