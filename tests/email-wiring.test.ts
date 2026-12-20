import { afterEach, describe, expect, it, vi } from "vitest";
import type { EmailMessage } from "@/server/email/provider";

const MESSAGE: EmailMessage = {
  to: "owner@example.uz",
  template: "STAFF_INVITE",
  locale: "uz",
  params: { inviteUrl: "http://localhost:3000/login?invite=abc", companyName: "Acme", role: "MANAGER" },
};

// Throwaway values for the environment parser; none of them is a real secret.
const BASE_ENV = {
  DATABASE_URL: "postgresql://user:pass@localhost:5432/test",
  REDIS_URL: "redis://localhost:6379",
  APP_URL: "http://localhost:3000",
  SESSION_SECRET: "test-session-secret-0123456789abcdef",
};

/** A fresh module graph per call: getDeps caches its result and reads NODE_ENV once. */
async function loadDeps(env: Record<string, string>) {
  vi.resetModules();
  vi.doMock("@/lib/prisma", () => ({ prisma: {} }));
  vi.unstubAllEnvs();
  for (const [name, value] of Object.entries({ ...BASE_ENV, ...env })) vi.stubEnv(name, value);
  const { getDeps } = await import("@/server/deps");
  return getDeps();
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.doUnmock("@/lib/prisma");
});

describe("staff-invite email wiring", () => {
  it("uses the stub outside production and prints the message", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const { email } = await loadDeps({ NODE_ENV: "test", EMAIL_PROVIDER: "stub" });
    expect(email.name).toBe("stub");
    expect(await email.send(MESSAGE)).toEqual({ ok: true });
    expect(log).toHaveBeenCalledWith(expect.stringContaining("[email:stub] to=owner@example.uz template=STAFF_INVITE"));
  });

  it("refuses to send through the stub in production", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const { email } = await loadDeps({ NODE_ENV: "production", EMAIL_PROVIDER: "stub" });
    expect(await email.send(MESSAGE)).toEqual({ ok: false, reason: "STUB_IN_PRODUCTION" });
    expect(log).not.toHaveBeenCalled();
  });

  it("reports a missing adapter when the mode is live", async () => {
    const { email } = await loadDeps({ NODE_ENV: "test", EMAIL_PROVIDER: "live" });
    expect(email.name).toBe("live");
    expect(await email.send(MESSAGE)).toEqual({ ok: false, reason: "NO_ADAPTER" });
  });

  it("reads no environment while the deps are built", async () => {
    const { email } = await loadDeps({ SESSION_SECRET: "too-short" });
    await expect(email.send(MESSAGE)).rejects.toThrow("Invalid environment variables");
  });
});