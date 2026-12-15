import { selectProvider } from "@/server/integrations/registry";
import type { EmailProvider } from "./provider";
import { createStubEmailProvider, type StubEmailOptions } from "./stub";

const unwired = (): EmailProvider => ({
  name: "live",
  async send() {
    return { ok: false, reason: "NO_ADAPTER" };
  },
});

/** A live adapter is passed as `live` once the provider's documentation exists. */
export function createEmailProvider(
  mode: string | undefined,
  options: StubEmailOptions,
  live: () => EmailProvider = unwired,
): EmailProvider {
  return selectProvider<EmailProvider>(mode, { stub: () => createStubEmailProvider(options), live });
}