import { expect, test } from "@playwright/test";

test("ingest refuses a request without a key", async ({ request }) => {
  const response = await request.post("/api/gps/ingest", { data: { points: [] } });
  expect(response.status()).toBe(401);
});

test("PWA files are public", async ({ request }) => {
  for (const path of ["/manifest.webmanifest", "/sw.js", "/driver-icon.svg"]) {
    expect((await request.get(path)).status(), path).toBe(200);
  }
});

test("a bad tracking link shows nothing about any order", async ({ page }) => {
  await page.goto("/track/not-a-token");
  await expect(page.getByTestId("track-invalid")).toBeVisible();
});

test("map and driver pages need a session", async ({ page }) => {
  for (const path of ["/map", "/driver"]) {
    await page.goto(path);
    expect(new URL(page.url()).pathname).not.toBe(path);
  }
});