import { expect, test } from "@playwright/test";

for (const path of ["/settings/cargo-rules", "/settings/document-control"]) {
  test(`sends anonymous visitors from ${path} to the login page`, async ({ page }) => {
    await page.goto(path);
    await expect(page).toHaveURL(new RegExp(`/login\\?next=${encodeURIComponent(path)}$`));
    await expect(page.getByTestId("login-form")).toBeVisible();
  });
}

test("answers anonymous reads with 401 and no data", async ({ request }) => {
  for (const path of ["/api/cargo/rules", "/api/cargo/categories", "/api/documents/policy"]) {
    const response = await request.get(path);
    expect(response.status(), path).toBe(401);
    expect(await response.json(), path).toEqual({ error: { code: "UNAUTHENTICATED" } });
  }
});

test("answers anonymous writes with 401", async ({ request }) => {
  const writes: Array<{
    method: "POST" | "PUT" | "PATCH" | "DELETE";
    path: string;
    data?: Record<string, unknown>;
  }> = [
    { method: "PUT", path: "/api/cargo/rules", data: { reset: "defaults" } },
    { method: "POST", path: "/api/cargo/categories", data: { name: "Anonymous category" } },
    { method: "PATCH", path: "/api/cargo/categories/abc123", data: { isActive: false } },
    { method: "DELETE", path: "/api/cargo/categories/abc123" },
    { method: "PUT", path: "/api/documents/policy", data: { mode: "STRICT" } },
    {
      method: "POST",
      path: "/api/assignments/check",
      data: {
        cargoCategoryId: "abc123",
        vehicleId: "abc123",
        windowStart: "2026-12-01",
        windowEnd: "2026-12-03",
      },
    },
  ];

  for (const { method, path, data } of writes) {
    const response = await request.fetch(path, { method, data });
    expect(response.status(), `${method} ${path}`).toBe(401);
  }
});