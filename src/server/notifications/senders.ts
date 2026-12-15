import { selectProvider } from "@/server/integrations/registry";

const MAX_RECORDED = 100;

export interface SmsSender {
  readonly name: "stub" | "live";
  /** Throws when the message could not be sent. */
  send(toPhone: string, text: string): Promise<{ providerMessageId: string | null }>;
}

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
}

export interface EmailSender {
  readonly name: "stub" | "live";
  send(message: EmailMessage): Promise<void>;
}

export interface StubSmsSender extends SmsSender {
  readonly sent: Array<{ to: string; text: string }>;
  fail: boolean;
}

export interface StubEmailSender extends EmailSender {
  readonly sent: EmailMessage[];
  fail: boolean;
}

export function createStubSmsSender(): StubSmsSender {
  const sent: Array<{ to: string; text: string }> = [];
  const sender: StubSmsSender = {
    name: "stub",
    sent,
    fail: false,
    async send(to, text) {
      if (sender.fail) throw new Error("stub sms failure");
      sent.push({ to, text });
      if (sent.length > MAX_RECORDED) sent.shift();
      return { providerMessageId: `stub-${sent.length}` };
    },
  };
  return sender;
}

export function createStubEmailSender(): StubEmailSender {
  const sent: EmailMessage[] = [];
  const sender: StubEmailSender = {
    name: "stub",
    sent,
    fail: false,
    async send(message) {
      if (sender.fail) throw new Error("stub email failure");
      sent.push(message);
      if (sent.length > MAX_RECORDED) sent.shift();
    },
  };
  return sender;
}

/** Live sending is not wired for notifications yet: every send fails and is recorded as FAILED. */
export function createSmsSender(mode: string | undefined): SmsSender {
  if (mode !== "live") return createStubSmsSender();
  return {
    name: "live",
    async send() {
      throw new Error("LIVE_SMS_SENDER_NOT_WIRED");
    },
  };
}

const unwiredEmailSender = (): EmailSender => ({
  name: "live",
  async send() {
    throw new Error("LIVE_EMAIL_SENDER_NOT_WIRED");
  },
});

export function createEmailSender(mode: string | undefined, live: () => EmailSender = unwiredEmailSender): EmailSender {
  return selectProvider<EmailSender>(mode, { stub: createStubEmailSender, live });
}