import type { SmsProvider } from "./sms-provider";

export interface StubSmsOptions {
  isProduction: boolean;
  log?: (line: string) => void;
}

/** Development only: prints the code to the server console. In production it logs nothing and reports failure. */
export function createStubSmsProvider(options: StubSmsOptions): SmsProvider {
  const log = options.log ?? ((line: string): void => console.log(line));
  return {
    name: "stub",
    async sendOtp(phone, code) {
      if (options.isProduction) return { ok: false, reason: "STUB_IN_PRODUCTION" };
      log(`[sms:stub] code for ${phone}: ${code}`);
      return { ok: true };
    },
  };
}