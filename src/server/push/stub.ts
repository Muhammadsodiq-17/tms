import type { PushMessage, PushProvider, PushResult, PushTarget } from "./provider";

const MAX_RECORDED = 100;

export interface StubPushProvider extends PushProvider {
  readonly sent: Array<{ target: PushTarget; message: PushMessage }>;
  /** Result per endpoint; anything not listed is SENT. */
  readonly outcomes: Map<string, PushResult>;
}

export function createStubPushProvider(): StubPushProvider {
  const sent: Array<{ target: PushTarget; message: PushMessage }> = [];
  const outcomes = new Map<string, PushResult>();
  return {
    name: "stub",
    sent,
    outcomes,
    async send(target, message) {
      sent.push({ target, message });
      if (sent.length > MAX_RECORDED) sent.shift();
      return outcomes.get(target.endpoint) ?? "SENT";
    },
  };
}
