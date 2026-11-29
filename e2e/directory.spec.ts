import { expect, test } from "@playwright/test";

const PAGES = [
  { path: "/clients", next: "%2Fclients" },
  { path: "/vehicles", next: "%2Fvehicles" },
  { path: "/drivers", next: "%2Fdrivers" },
  { path: "/clients/abc123", next: "%2Fclients%2Fabc123" },
];

for (const { path, next } of PAGES) {
  test(`sends anonymous visitors from ${path} to the login page`, async ({ page }) => {
    await page.goto(path);
    await expect(page).toHaveURL(new RegExp(`/login\\?next=${next}$`));
    await expect(page.getByTestId("login-form")).toBeVisible();
  });
}

test("answers anonymous reads with 401 and no data", async ({ request }) => {
  const paths = [
    "/api/clients",
    "/api/clients/abc123",
    "/api/vehicles",
    "/api/vehicles/abc123",
    "/api/vehicle-kinds",
    "/api/drivers",
    "/api/drivers/abc123",
    "/api/drivers/linkable-users",
    "/api/plans/usage",
  ];
  for (const path of paths) {
    const response = await request.get(path);
    expect(response.status(), path).toBe(401);
    expect(await response.json(), path).toEqual({ error: { code: "UNAUTHENTICATED" } });
  }
});

test("answers anonymous writes with 401", async ({ request }) => {
  const writes: Array<{ method: "POST" | "PATCH" | "DELETE"; path: string; data?: Record<string, unknown> }> = [
    { method: "POST", path: "/api/clients", data: { name: "Anonymous Client" } },
    { method: "POST", path: "/api/vehicles", data: { kindId: "k", plate: "01A123BC", capacityKg: 1000 } },
    { method: "POST", path: "/api/vehicle-kinds", data: { name: "Anonymous kind" } },
    { method: "POST", path: "/api/drivers", data: { fullName: "Anonymous Driver", phone: "+998901234567" } },
    { method: "PATCH", path: "/api/clients/abc123", data: { name: "Hijacked" } },
    { method: "DELETE", path: "/api/vehicles/abc123" },
  ];
  for (const { method, path, data } of writes) {
    const response = await request.fetch(path, { method, data });
    expect(response.status(), `${method} ${path}`).toBe(401);
  }
});