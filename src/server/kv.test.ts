import type Redis from "ioredis";
import { describe, expect, it } from "vitest";
import { createMemoryKv, createRedisKv } from "./kv";

describe("memory kv", () => {
  it("stores, reads and deletes values", async () => {
    const kv = createMemoryKv();
    await kv.set("a", "1");
    await kv.set("b", "2");
    expect(await kv.get("a")).toBe("1");
    await kv.del("a", "b", "missing");
    expect(await kv.get("a")).toBeNull();
    expect(await kv.get("b")).toBeNull();
  });

  it("expires values after their ttl", async () => {
    const clock = { value: 0 };
    const kv = createMemoryKv(() => clock.value);
    await kv.set("a", "1", 10);
    clock.value = 9_999;
    expect(await kv.get("a")).toBe("1");
    clock.value = 10_000;
    expect(await kv.get("a")).toBeNull();
  });

  it("reports ttl codes", async () => {
    const clock = { value: 0 };
    const kv = createMemoryKv(() => clock.value);
    expect(await kv.ttl("missing")).toBe(-2);
    await kv.set("forever", "1");
    expect(await kv.ttl("forever")).toBe(-1);
    await kv.set("short", "1", 60);
    clock.value = 30_000;
    expect(await kv.ttl("short")).toBe(30);
  });

  it("incr is a fixed window that never extends the ttl", async () => {
    const clock = { value: 0 };
    const kv = createMemoryKv(() => clock.value);
    expect(await kv.incr("n", 60)).toBe(1);
    clock.value = 30_000;
    expect(await kv.incr("n", 60)).toBe(2);
    expect(await kv.ttl("n")).toBe(30);
    clock.value = 60_000;
    expect(await kv.incr("n", 60)).toBe(1);
  });
});

describe("redis adapter", () => {
  function fakeClient(): { client: Redis; calls: unknown[][] } {
    const calls: unknown[][] = [];
    const fake = {
      get: async (key: string) => {
        calls.push(["get", key]);
        return "value";
      },
      set: async (...args: unknown[]) => {
        calls.push(["set", ...args]);
        return "OK";
      },
      del: async (...keys: string[]) => {
        calls.push(["del", ...keys]);
        return keys.length;
      },
      ttl: async (key: string) => {
        calls.push(["ttl", key]);
        return 42;
      },
      eval: async (script: string, count: number, ...args: string[]) => {
        calls.push(["eval", script.includes("INCR"), count, ...args]);
        return "3";
      },
    };
    return { client: fake as unknown as Redis, calls };
  }

  it("maps each operation to the matching command", async () => {
    const { client, calls } = fakeClient();
    const kv = createRedisKv(() => client);
    expect(await kv.get("k")).toBe("value");
    await kv.set("k", "v");
    await kv.set("k", "v", 30);
    await kv.del("a", "b");
    await kv.del();
    expect(await kv.ttl("k")).toBe(42);
    expect(await kv.incr("n", 600)).toBe(3);
    expect(calls).toEqual([
      ["get", "k"],
      ["set", "k", "v"],
      ["set", "k", "v", "EX", 30],
      ["del", "a", "b"],
      ["ttl", "k"],
      ["eval", true, 1, "n", "600"],
    ]);
  });
});