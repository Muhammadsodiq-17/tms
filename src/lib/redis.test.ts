import { afterAll, describe, expect, it } from "vitest";
import { getRedis } from "./redis";

describe("getRedis", () => {
  afterAll(() => {
    getRedis().disconnect();
  });

  it("returns one shared client", () => {
    expect(getRedis()).toBe(getRedis());
  });

  it("does not connect until the first command", () => {
    expect(getRedis().status).toBe("wait");
  });
});