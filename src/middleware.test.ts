import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { middleware } from "./middleware";

function call(path: string, cookie?: string): Response {
  const headers: Record<string, string> = cookie === undefined ? {} : { cookie };
  return middleware(new NextRequest(`http://localhost:3000${path}`, { headers }));
}

describe("middleware", () => {
  it("redirects anonymous visitors from protected pages to /login with the target", () => {
    const response = call("/dashboard");
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("http://localhost:3000/login?next=%2Fdashboard");
  });

  it("keeps the path and query of the page that was asked for", () => {
    const response = call("/orders/5?tab=docs");
    expect(response.headers.get("location")).toBe("http://localhost:3000/login?next=%2Forders%2F5%3Ftab%3Ddocs");
  });

  it("treats an empty session cookie as anonymous", () => {
    expect(call("/settings/permissions", "tms_session=").status).toBe(307);
  });

  it("lets visitors with a session cookie through", () => {
    const response = call("/dashboard", "tms_session=abc");
    expect(response.status).toBe(200);
    expect(response.headers.get("x-middleware-next")).toBe("1");
  });

  it.each(["/", "/login", "/track/abc", "/verify/abc", "/ordersx", "/api/permissions"])("leaves %s public", (path) => {
    const response = call(path);
    expect(response.status).toBe(200);
    expect(response.headers.get("x-middleware-next")).toBe("1");
  });
});