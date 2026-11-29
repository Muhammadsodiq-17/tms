export type SmsSendResult = { ok: true } | { ok: false; reason: string };

export interface SmsProvider {
  readonly name: "stub" | "live";
  /** Sends a one-time login code. Implementations must never log the code in production. */
  sendOtp(phone: string, code: string): Promise<SmsSendResult>;
}