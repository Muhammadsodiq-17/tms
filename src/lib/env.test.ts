import { describe, expect, it } from "vitest";
import { getEnv, parseEnv, resetEnvCacheForTests } from "./env";

const valid = {
  DATABASE_URL: "postgresql://user:pass@localhost:5432/db",
  REDIS_URL: "redis://localhost:6379",
  APP_URL: "http://localhost:3000",
  SESSION_SECRET: "x".repeat(32),
};

describe("parseEnv", () => {
  it("accepts a minimal valid environment and applies defaults", () => {
    const env = parseEnv(valid);
    expect(env.NODE_ENV).toBe("development");
    expect(env.SOCKET_PORT).toBe(4001);
    expect(env.SOCKET_CORS_ORIGIN).toBe("http://localhost:3000");
    expect(env.SMS_PROVIDER).toBe("stub");
    expect(env.EMAIL_PROVIDER).toBe("stub");
    expect(env.TELEGRAM_PROVIDER).toBe("stub");
    expect(env.ROUTING_PROVIDER).toBe("stub");
    expect(env.STORAGE_PROVIDER).toBe("stub");
    expect(env.TELEGRAM_BOT_TOKEN).toBeUndefined();
  });

  it("treats empty strings as unset", () => {
    const env = parseEnv({ ...valid, TELEGRAM_BOT_TOKEN: "", SOCKET_PORT: "", SMS_PROVIDER: "" });
    expect(env.TELEGRAM_BOT_TOKEN).toBeUndefined();
    expect(env.SOCKET_PORT).toBe(4001);
    expect(env.SMS_PROVIDER).toBe("stub");
  });

  it("coerces the socket port to a number", () => {
    expect(parseEnv({ ...valid, SOCKET_PORT: "5005" }).SOCKET_PORT).toBe(5005);
  });

  it("names every missing variable and never prints values", () => {
    let message = "";
    try {
      parseEnv({ SESSION_SECRET: "short-secret-value" });
    } catch (error) {
      message = error instanceof Error ? error.message : "";
    }
    expect(message).toContain("DATABASE_URL");
    expect(message).toContain("REDIS_URL");
    expect(message).toContain("APP_URL");
    expect(message).toContain("SESSION_SECRET");
    expect(message).not.toContain("short-secret-value");
  });

  it("rejects a short session secret", () => {
    expect(() => parseEnv({ ...valid, SESSION_SECRET: "too-short" })).toThrow(/SESSION_SECRET/);
  });

  it("rejects an unknown provider mode", () => {
    expect(() => parseEnv({ ...valid, SMS_PROVIDER: "maybe" })).toThrow(/SMS_PROVIDER/);
  });

  it("rejects non-postgres database urls", () => {
    expect(() => parseEnv({ ...valid, DATABASE_URL: "mysql://localhost/db" })).toThrow(/DATABASE_URL/);
  });

  it("requires a Telegram bot token only for the live provider", () => {
    expect(() => parseEnv({ ...valid, TELEGRAM_PROVIDER: "live" })).toThrow(/TELEGRAM_BOT_TOKEN/);
    const env = parseEnv({ ...valid, TELEGRAM_PROVIDER: "live", TELEGRAM_BOT_TOKEN: "token-value" });
    expect(env.TELEGRAM_PROVIDER).toBe("live");
  });
});

describe("getEnv", () => {
  it("reads process.env once and caches the result", () => {
    resetEnvCacheForTests();
    const first = getEnv();
    const second = getEnv();
    expect(second).toBe(first);
    expect(first.APP_URL).toBe("http://localhost:3000");
    resetEnvCacheForTests();
  });
});