import { afterAll, describe, expect, it, vi } from "vitest";
import { prisma } from "./prisma";

describe("prisma singleton", () => {
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("creates a client without connecting", () => {
    expect(prisma).toBeDefined();
    expect(typeof prisma.$connect).toBe("function");
  });

  it("reuses the cached client after a module reload", async () => {
    vi.resetModules();
    const reloaded = await import("./prisma");
    expect(reloaded.prisma).toBe(prisma);
  });
});