import { expect, test, type Page } from "@playwright/test";

async function openLogin(page: Page, query = ""): Promise<void> {
  await page.goto(`/login${query}`);
  await expect(page.getByTestId("login-form")).toHaveAttribute("data-ready", "true");
}

test("redirects anonymous visitors from protected pages to the login page", async ({ page }) => {
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/login\?next=%2Fdashboard$/);
  await expect(page.getByTestId("login-form")).toBeVisible();

  await page.goto("/orders/5?tab=1");
  await expect(page).toHaveURL(/\/login\?next=%2Forders%2F5%3Ftab%3D1$/);
});

test("keeps safe next paths and drops unsafe ones", async ({ page }) => {
  await openLogin(page, "?next=%2Forders%2F5");
  await expect(page.getByTestId("login-form")).toHaveAttribute("data-next-path", "/orders/5");

  await openLogin(page, "?next=%2F%2Fevil.example");
  await expect(page.getByTestId("login-form")).toHaveAttribute("data-next-path", "/dashboard");

  await openLogin(page, "?next=https%3A%2F%2Fevil.example");
  await expect(page.getByTestId("login-form")).toHaveAttribute("data-next-path", "/dashboard");
});

test("validates the phone number before sending anything", async ({ page }) => {
  let otpRequests = 0;
  page.on("request", (request) => {
    if (request.url().includes("/api/auth/request-otp")) otpRequests += 1;
  });

  await openLogin(page);
  await page.getByTestId("phone-input").fill("12345");
  await page.getByTestId("send-code").click();
  await expect(page.getByTestId("form-error")).toContainText("Raqamni +998 bilan");
  expect(otpRequests).toBe(0);
});

test("walks a new visitor through phone, code and company creation (mocked API)", async ({ page }) => {
  let sentPhone = "";
  let createdCompany = "";

  await page.route("**/api/auth/request-otp", async (route) => {
    const payload = route.request().postDataJSON() as { phone?: string };
    sentPhone = payload.phone ?? "";
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, expiresInSeconds: 300 }) });
  });
  await page.route("**/api/auth/verify-otp", async (route) => {
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ status: "SIGNUP_REQUIRED" }) });
  });
  await page.route("**/api/company", async (route) => {
    const payload = route.request().postDataJSON() as { companyName?: string };
    createdCompany = payload.companyName ?? "";
    await route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({ status: "AUTHENTICATED", user: { id: "u1", role: "OWNER", fullName: "Ali", locale: "uz" } }),
    });
  });

  await openLogin(page);
  await page.getByTestId("phone-input").fill("90 123 45 67");
  await page.getByTestId("send-code").click();

  await expect(page.getByTestId("code-input")).toBeVisible();
  await expect(page.getByTestId("code-sent")).toContainText("+998 90 123 45 67");
  expect(sentPhone).toBe("+998901234567");

  await page.getByTestId("code-input").fill("123456");
  await page.getByTestId("verify-code").click();

  await expect(page.getByTestId("company-input")).toBeVisible();
  await page.getByTestId("company-input").fill("Namuna Yuk");
  await page.getByTestId("name-input").fill("Ali Valiyev");

  const navigation = page.waitForRequest((request) => new URL(request.url()).pathname === "/dashboard");
  await page.getByTestId("create-company").click();
  await navigation;
  expect(createdCompany).toBe("Namuna Yuk");
});

test("shows server errors in the visitor's language", async ({ page }) => {
  await page.route("**/api/auth/request-otp", async (route) => {
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, expiresInSeconds: 300 }) });
  });
  await page.route("**/api/auth/verify-otp", async (route) => {
    await route.fulfill({
      status: 400,
      contentType: "application/json",
      body: JSON.stringify({ error: { code: "OTP_INVALID", attemptsLeft: 3 } }),
    });
  });

  await openLogin(page);
  await page.getByTestId("phone-input").fill("+998901234567");
  await page.getByTestId("send-code").click();
  await page.getByTestId("code-input").fill("000000");
  await page.getByTestId("verify-code").click();
  await expect(page.getByTestId("form-error")).toHaveText("Kod noto'g'ri. Qolgan urinishlar: 3.");

  await page.getByTestId("locale-ru").click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Вход в систему");
});

test("answers anonymous API calls with 401", async ({ request }) => {
  for (const path of ["/api/auth/me", "/api/permissions", "/api/company/users", "/api/me/preferences"]) {
    const response = await request.get(path);
    expect(response.status(), path).toBe(401);
    expect(await response.json(), path).toEqual({ error: { code: "UNAUTHENTICATED" } });
  }
});