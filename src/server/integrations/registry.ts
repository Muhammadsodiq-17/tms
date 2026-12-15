export type ProviderMode = "stub" | "live";
export type IntegrationId = "telegram" | "email" | "push" | "sms" | "routing" | "storage";

export interface IntegrationDef {
  id: IntegrationId;
  modeVar: string;
  /** Required whenever the mode is live. */
  secrets: readonly string[];
  /** Required only for a live production instance. */
  productionSecrets: readonly string[];
}

/** A new adapter adds its secret names here AND to the schema in src/lib/env.ts. */
export const INTEGRATIONS: readonly IntegrationDef[] = [
  {
    id: "telegram",
    modeVar: "TELEGRAM_PROVIDER",
    secrets: ["TELEGRAM_BOT_TOKEN"],
    productionSecrets: ["TELEGRAM_WEBHOOK_SECRET"],
  },
  { id: "email", modeVar: "EMAIL_PROVIDER", secrets: [], productionSecrets: [] },
  {
    id: "push",
    modeVar: "PUSH_PROVIDER",
    secrets: ["PUSH_VAPID_PUBLIC_KEY", "PUSH_VAPID_PRIVATE_KEY", "PUSH_VAPID_SUBJECT"],
    productionSecrets: [],
  },
  { id: "sms", modeVar: "SMS_PROVIDER", secrets: [], productionSecrets: [] },
  { id: "routing", modeVar: "ROUTING_PROVIDER", secrets: [], productionSecrets: [] },
  { id: "storage", modeVar: "STORAGE_PROVIDER", secrets: [], productionSecrets: [] },
];

export function selectProvider<T>(mode: string | undefined, factories: { stub: () => T; live: () => T }): T {
  return mode === "live" ? factories.live() : factories.stub();
}

export function missingSecrets(
  source: Readonly<Record<string, unknown>>,
  production: boolean,
): Array<{ name: string; modeVar: string }> {
  return INTEGRATIONS.filter((item) => source[item.modeVar] === "live").flatMap((item) =>
    [...item.secrets, ...(production ? item.productionSecrets : [])]
      .filter((name) => source[name] === undefined || source[name] === "")
      .map((name) => ({ name, modeVar: item.modeVar })),
  );
}