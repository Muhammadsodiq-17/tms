import { describe, expect, it } from "vitest";
import { checkHealth, handleHealth, type HealthReport } from "./handler";

const ok = (): Promise<unknown> => Promise.resolve("fine");
const rejects = (message: string) => (): Promise<unknown> => Promise.reject(new Error(message));
const hangs = (): Promise<unknown> => new Promise(() => undefined);

describe("handleHealth", () => {
  it("answers 200 when the database and redis respond", async () => {
    const response = await handleHealth({ pingDatabase: ok, pingRedis: ok });
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(await response.json()).toEqual({ status: "ok", checks: { database: "ok", redis: "ok" } });
  });

  it("answers 503 when the database is down", async () => {
    const response = await handleHealth({ pingDatabase: rejects("db down"), pingRedis: ok });
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ status: "degraded", checks: { database: "fail", redis: "ok" } });
  });

  it("answers 503 when redis is down", async () => {
    const response = await handleHealth({ pingDatabase: ok, pingRedis: rejects("redis down") });
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ status: "degraded", checks: { database: "ok", redis: "fail" } });
  });

  it("treats a hanging dependency as a failure once the timeout passes", async () => {
    const report = await checkHealth({ pingDatabase: ok, pingRedis: hangs, timeoutMs: 20 });
    expect(report.checks).toEqual({ database: "ok", redis: "fail" });
  });

  it("treats a synchronous throw as a failure", async () => {
    const report = await checkHealth({
      pingDatabase: () => {
        throw new Error("boom");
      },
      pingRedis: ok,
    });
    expect(report.checks.database).toBe("fail");
  });

  it("does not leak error details", async () => {
    const secret = "password authentication failed for user tms at db.internal:5432";
    const response = await handleHealth({ pingDatabase: rejects(secret), pingRedis: rejects(secret) });
    const text = await response.text();
    for (const leaked of ["password", "db.internal", "5432", "tms", "boom"]) {
      expect(text).not.toContain(leaked);
    }
    const body = JSON.parse(text) as HealthReport;
    expect(Object.keys(body).sort()).toEqual(["checks", "status"]);
    expect(Object.keys(body.checks).sort()).toEqual(["database", "redis"]);
  });
});