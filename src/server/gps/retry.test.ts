import { Prisma } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import { retryConflicts } from "./prisma-repo";

const conflict = () => new Prisma.PrismaClientKnownRequestError("write conflict", { code: "P2034", clientVersion: "test" });

describe("retryConflicts", () => {
  it("runs again after a write conflict and returns the result", async () => {
    const run = vi.fn<() => Promise<string>>();
    run.mockRejectedValueOnce(conflict()).mockRejectedValueOnce(conflict()).mockResolvedValue("ok");
    expect(await retryConflicts(run)).toBe("ok");
    expect(run).toHaveBeenCalledTimes(3);
  });

  it("gives up after five attempts and rethrows the conflict", async () => {
    const run = vi.fn(async () => {
      throw conflict();
    });
    await expect(retryConflicts(run)).rejects.toMatchObject({ code: "P2034" });
    expect(run).toHaveBeenCalledTimes(5);
  });

  it("does not retry other errors", async () => {
    const run = vi.fn(async () => {
      throw new Error("boom");
    });
    await expect(retryConflicts(run)).rejects.toThrow("boom");
    expect(run).toHaveBeenCalledTimes(1);
  });
});