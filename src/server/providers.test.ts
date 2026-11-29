import { describe, expect, it } from "vitest";
import { createStubEmailProvider } from "./email/stub";
import { createStubSmsProvider } from "./auth/sms-stub";

describe("sms stub", () => {
  it("prints the code outside production", async () => {
    const lines: string[] = [];
    const sms = createStubSmsProvider({ isProduction: false, log: (line) => lines.push(line) });
    expect(await sms.sendOtp("+998901234567", "123456")).toEqual({ ok: true });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("123456");
  });

  it("never logs in production and reports failure", async () => {
    const lines: string[] = [];
    const sms = createStubSmsProvider({ isProduction: true, log: (line) => lines.push(line) });
    expect(await sms.sendOtp("+998901234567", "123456")).toEqual({ ok: false, reason: "STUB_IN_PRODUCTION" });
    expect(lines).toEqual([]);
  });
});

describe("email stub", () => {
  const message = {
    to: "a@b.example",
    template: "STAFF_INVITE" as const,
    locale: "uz" as const,
    params: { inviteUrl: "http://localhost:3000/login?invite=token" },
  };

  it("prints the message outside production", async () => {
    const lines: string[] = [];
    const email = createStubEmailProvider({ isProduction: false, log: (line) => lines.push(line) });
    expect(await email.send(message)).toEqual({ ok: true });
    expect(lines[0]).toContain("a@b.example");
    expect(lines[0]).toContain("invite=token");
  });

  it("never logs in production and reports failure", async () => {
    const lines: string[] = [];
    const email = createStubEmailProvider({ isProduction: true, log: (line) => lines.push(line) });
    expect(await email.send(message)).toEqual({ ok: false, reason: "STUB_IN_PRODUCTION" });
    expect(lines).toEqual([]);
  });
});