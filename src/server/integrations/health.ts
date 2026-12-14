import { INTEGRATIONS, type IntegrationId, type ProviderMode } from "./registry";

export interface HealthResult {
  id: IntegrationId;
  mode: ProviderMode;
  status: "ok" | "fail" | "skipped";
  /** Our own safe code, never a provider's error text. */
  code: string | null;
}

/** Resolves to null when healthy. Must not send anything to a user. */
export type HealthCheck = () => Promise<string | null>;

export function checkIntegrations(
  source: Readonly<Record<string, unknown>>,
  checks: Partial<Record<IntegrationId, HealthCheck>>,
): Promise<HealthResult[]> {
  return Promise.all(
    INTEGRATIONS.map(async ({ id, modeVar }): Promise<HealthResult> => {
      if (source[modeVar] !== "live") return { id, mode: "stub", status: "skipped", code: null };
      const check = checks[id];
      if (check === undefined) return { id, mode: "live", status: "fail", code: "NO_ADAPTER" };
      const code = await check().catch(() => "CHECK_FAILED");
      return { id, mode: "live", status: code === null ? "ok" : "fail", code };
    }),
  );
}