import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  ApiError,
  assertSameOrigin,
  errorResponse,
  getClientIp,
  getRequestMeta,
  handle,
  jsonResponse,
  phoneField,
  readJson,
  zEnum,
} from "./http";

function post(body: string, contentType = "application/json", headers: Record<string, string> = {}): Request {
  return new Request("http://localhost:3000/x", {
    method: "POST",
    headers: { "content-type": contentType, ...headers },
    body,
  });
}

describe("responses", () => {
  it("serialises json with no-store caching", async () => {
    const response = jsonResponse({ a: 1 }, 201);
    expect(response.status).toBe(201);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ a: 1 });
  });

  it("maps ApiError to its status, code and Retry-After", async () => {
    const response = errorResponse(new ApiError(429, "RATE_LIMITED", { retryAfterSeconds: 42 }));
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("42");
    expect(await response.json()).toEqual({ error: { code: "RATE_LIMITED", retryAfterSeconds: 42 } });
  });

  it("maps validation errors to 400 with issue paths", async () => {
    const result = z.object({ a: z.string() }).safeParse({});
    expect(result.success).toBe(false);
    if (result.success) return;
    const response = errorResponse(result.error);
    const body = (await response.json()) as { error: { code: string; issues: Array<{ path: string }> } };
    expect(response.status).toBe(400);
    expect(body.error.code).toBe("VALIDATION_FAILED");
    expect(body.error.issues[0]?.path).toBe("a");
  });

  it("hides unexpected error details", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const response = await handle(async () => {
      throw new Error("secret database detail");
    });
    expect(response.status).toBe(500);
    expect(JSON.stringify(await response.json())).not.toContain("secret");
    spy.mockRestore();
  });
});

describe("readJson", () => {
  const schema = z.object({ name: z.string() }).strict();

  it("parses valid json", async () => {
    expect(await readJson(post('{"name":"x"}'), schema)).toEqual({ name: "x" });
  });

  it("rejects a wrong content type, bad json, huge bodies and unknown keys", async () => {
    await expect(readJson(post("{}", "text/plain"), schema)).rejects.toMatchObject({ status: 415 });
    await expect(readJson(post("{nope"), schema)).rejects.toMatchObject({ code: "INVALID_JSON" });
    await expect(readJson(post(JSON.stringify({ name: "x".repeat(70_000) })), schema)).rejects.toMatchObject({
      status: 413,
    });
    await expect(readJson(post('{"name":"x","companyId":"other"}'), schema)).rejects.toThrow();
  });
});

describe("request helpers", () => {
  it("reads the client ip", () => {
    const headers = (value: Record<string, string>): Request => new Request("http://x", { headers: value });
    expect(getClientIp(headers({ "x-forwarded-for": "1.2.3.4, 10.0.0.1" }))).toBe("1.2.3.4");
    expect(getClientIp(headers({ "x-real-ip": "5.6.7.8" }))).toBe("5.6.7.8");
    expect(getClientIp(headers({}))).toBe("unknown");
    expect(getRequestMeta(headers({})).ip).toBeNull();
  });

  it("checks the origin on writes only", () => {
    const app = "http://localhost:3000";
    expect(() => assertSameOrigin(post("{}", "application/json", { origin: app }), app)).not.toThrow();
    expect(() => assertSameOrigin(post("{}"), app)).not.toThrow();
    expect(() => assertSameOrigin(post("{}", "application/json", { origin: "https://evil.example" }), app)).toThrow(
      ApiError,
    );
    const get = new Request("http://localhost:3000/x", { headers: { origin: "https://evil.example" } });
    expect(() => assertSameOrigin(get, app)).not.toThrow();
  });
});

describe("shared schemas", () => {
  it("normalises phones and rejects bad ones", () => {
    expect(phoneField.parse("+998 90 123 45 67")).toBe("+998901234567");
    expect(phoneField.safeParse("12345").success).toBe(false);
  });

  it("zEnum accepts listed values only", () => {
    const schema = zEnum(["a", "b"] as const);
    expect(schema.safeParse("a").success).toBe(true);
    expect(schema.safeParse("c").success).toBe(false);
    expect(schema.safeParse(1).success).toBe(false);
  });
});