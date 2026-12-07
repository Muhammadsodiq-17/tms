import type { NotificationChannel } from "@prisma/client";

/** Fixed delivery order. */
export const CHANNELS = ["IN_APP", "PUSH", "TELEGRAM", "EMAIL", "SMS"] as const satisfies readonly NotificationChannel[];

/** Used when the user has no stored row. PUSH and TELEGRAM only take effect once linked; SMS costs money, so it is opt-in. */
export const DEFAULT_ENABLED: Readonly<Record<NotificationChannel, boolean>> = {
  IN_APP: true,
  PUSH: true,
  TELEGRAM: true,
  EMAIL: false,
  SMS: false,
};

export interface PreferenceRow {
  channel: NotificationChannel;
  enabled: boolean;
}

export interface Capabilities {
  push: boolean;
  telegram: boolean;
  sms: boolean;
  email: boolean;
}

export function isEnabled(prefs: readonly PreferenceRow[], channel: NotificationChannel): boolean {
  const stored = prefs.find((row) => row.channel === channel);
  return stored === undefined ? DEFAULT_ENABLED[channel] : stored.enabled;
}

/** Whether the user has what the channel needs (a phone number, a linked chat, a push subscription...). */
export function isAvailable(channel: NotificationChannel, capabilities: Capabilities): boolean {
  switch (channel) {
    case "IN_APP":
      return true;
    case "PUSH":
      return capabilities.push;
    case "TELEGRAM":
      return capabilities.telegram;
    case "EMAIL":
      return capabilities.email;
    case "SMS":
      return capabilities.sms;
  }
}

export function resolveChannels(prefs: readonly PreferenceRow[], capabilities: Capabilities): NotificationChannel[] {
  return CHANNELS.filter((channel) => isEnabled(prefs, channel) && isAvailable(channel, capabilities));
}
