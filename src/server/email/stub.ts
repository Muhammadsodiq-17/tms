import type { EmailProvider } from "./provider";

export interface StubEmailOptions {
  isProduction: boolean;
  log?: (line: string) => void;
}

/** Development only: prints the message (including invite links) to the server console. */
export function createStubEmailProvider(options: StubEmailOptions): EmailProvider {
  const log = options.log ?? ((line: string): void => console.log(line));
  return {
    name: "stub",
    async send(message) {
      if (options.isProduction) return { ok: false, reason: "STUB_IN_PRODUCTION" };
      log(`[email:stub] to=${message.to} template=${message.template} params=${JSON.stringify(message.params)}`);
      return { ok: true };
    },
  };
}