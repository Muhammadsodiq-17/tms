import { createStubPushProvider } from "./stub";

export interface PushTarget {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface PushMessage {
  title: string;
  body: string;
  url: string | null;
}

/** GONE: the subscription no longer exists and should be deleted. */
export type PushResult = "SENT" | "GONE" | "FAILED";

export interface PushProvider {
  readonly name: "stub" | "live";
  send(target: PushTarget, message: PushMessage): Promise<PushResult>;
}

/** PUSH_PROVIDER = "stub" (default). "live" is not implemented yet and reports FAILED for every send. */
export function createPushProvider(mode: string | undefined = process.env.PUSH_PROVIDER): PushProvider {
  if (mode !== "live") return createStubPushProvider();
  return {
    name: "live",
    async send() {
      return "FAILED";
    },
  };
}
