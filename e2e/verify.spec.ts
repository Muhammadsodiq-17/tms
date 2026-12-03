import { expect, test } from "@playwright/test";

test("the public check page does not ask for a login and answers 404 for a malformed token", async ({ page }) => {
  const response = await page.goto("/verify/not-a-token");
  expect(response?.status()).toBe(404);
  await expect(page).toHaveURL(/\/verify\/not-a-token$/);
  await expect(page.getByTestId("verify-not-found")).toBeVisible();
  await expect(page.getByTestId("login-form")).toHaveCount(0);
});

test("the public check page is not indexable", async ({ page }) => {
  await page.goto("/verify/not-a-token");
    const robots = await page.locator('meta[name="robots"]').first().getAttribute("content");
  expect(robots ?? "").toContain("noindex");
});

test("the public check API answers 404 JSON for a malformed token without a session", async ({ request }) => {
  const response = await request.get("/api/public/verify/not-a-token");
  expect(response.status()).toBe(404);
  expect(await response.json()).toEqual({ error: { code: "NOT_FOUND" } });
  expect(response.headers()["cache-control"]).toBe("no-store");
});

test("redirects anonymous visitors from the documents page to the login page", async ({ page }) => {
  await page.goto("/documents");
  await expect(page).toHaveURL(/\/login\?next=%2Fdocuments$/);
  await expect(page.getByTestId("login-form")).toBeVisible();
});

test("answers anonymous document API calls with 401", async ({ request }) => {
  for (const path of ["/api/documents", "/api/documents/doc_1", "/api/documents/doc_1/file", "/api/documents/ttn/order_1", "/api/documents/cmr/order_1"]) {
    const response = await request.get(path);
    expect(response.status(), path).toBe(401);
    expect(await response.json(), path).toEqual({ error: { code: "UNAUTHENTICATED" } });
  }
  const upload = await request.post("/api/documents", { multipart: { type: "OTHER", title: "Shartnoma" } });
  expect(upload.status()).toBe(401);
});
