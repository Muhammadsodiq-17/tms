import { expect, test } from "@playwright/test";

const PAGES = ["/orders", "/orders/new", "/orders/import", "/orders/abc123", "/cargo-board", "/schedule"];

for (const path of PAGES) {
  test(`sends anonymous visitors from ${path} to the login page`, async ({ page }) => {
    await page.goto(path);
    await expect(page).toHaveURL(new RegExp(`/login\\?next=${encodeURIComponent(path)}$`));
    await expect(page.getByTestId("login-form")).toBeVisible();
  });
}

test("answers anonymous reads with 401 and no data", async ({ request }) => {
  const paths = [
    "/api/orders",
    "/api/orders/abc123",
    "/api/orders/abc123/assign",
    "/api/orders/availability",
    "/api/orders/import/template",
    "/api/schedule",
  ];
  for (const path of paths) {
    const response = await request.get(path);
    expect(response.status(), path).toBe(401);
    expect(await response.json(), path).toEqual({ error: { code: "UNAUTHENTICATED" } });
  }
});

test("answers anonymous writes with 401", async ({ request }) => {
  const writes: Array<{ method: "POST" | "PATCH"; path: string; data: Record<string, unknown> }> = [
    { method: "POST", path: "/api/orders", data: { type: "LOCAL" } },
    { method: "PATCH", path: "/api/orders/abc123", data: { notes: "x" } },
    { method: "PATCH", path: "/api/orders/abc123/status", data: { status: "CANCELLED" } },
    { method: "POST", path: "/api/orders/abc123/assign", data: { vehicleId: "v", driverId: "d" } },
    { method: "POST", path: "/api/orders/import/commit", data: { jobId: "abc123" } },
  ];
  for (const { method, path, data } of writes) {
    const response = await request.fetch(path, { method, data });
    expect(response.status(), `${method} ${path}`).toBe(401);
  }
  const upload = await request.post("/api/orders/import/preview", {
    multipart: { file: { name: "orders.xlsx", mimeType: "application/octet-stream", buffer: Buffer.from("not a workbook") } },
  });
  expect(upload.status()).toBe(401);
});