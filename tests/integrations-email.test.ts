import { describe, expect, it } from "vitest";
import { createEmailProvider } from "@/server/email/select";
import type { EmailProvider } from "@/server/email/provider";
import { checkIntegrations } from "@/server/integrations/health";
import { createEmailSender } from "@/server/notifications/senders";

const message = { to: "a@example.test", template: "STAFF_INVITE", locale: "uz", params: {} } as const;

describe("email mode selection", () => {
  it("uses the stub unless the mode is live", () => {
    for (const mode of [undefined, "stub", "other"]) {
      expect(createEmailSender(mode).name).toBe("stub");
      expect(createEmailProvider(mode, { isProduction: false }).name).toBe("stub");
    }
  });

  it("fails safely in live mode without an adapter", async () => {
    await expect(createEmailSender("live").send({ to: message.to, subject: "s", text: "t" })).rejects.toThrow(
      "LIVE_EMAIL_SENDER_NOT_WIRED",
    );
    expect(await createEmailProvider("live", { isProduction: true }).send(message)).toEqual({
      ok: false,
      reason: "NO_ADAPTER",
    });
  });

  it("uses a supplied live adapter", async () => {
    const adapter: EmailProvider = { name: "live", send: async () => ({ ok: true }) };
    const provider = createEmailProvider("live", { isProduction: true }, () => adapter);
    expect(await provider.send(message)).toEqual({ ok: true });
  });

  it("never sends from the stub in production", async () => {
    const provider = createEmailProvider("stub", { isProduction: true });
    expect(await provider.send(message)).toEqual({ ok: false, reason: "STUB_IN_PRODUCTION" });
  });

  it("reports NO_ADAPTER in the health check", async () => {
    const results = await checkIntegrations({ EMAIL_PROVIDER: "live" }, {});
    expect(results.find((item) => item.id === "email")?.code).toBe("NO_ADAPTER");
  });
});