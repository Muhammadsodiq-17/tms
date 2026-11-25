import { expect, test, type Page } from "@playwright/test";

async function openLanding(page: Page): Promise<void> {
  await page.goto("/");
  await expect(page.getByTestId("theme-toggle")).toHaveAttribute("data-ready", "true");
  await expect(page.getByTestId("locale-switcher")).toHaveAttribute("data-ready", "true");
}

test("shows the Uzbek landing page by default", async ({ page }) => {
  await openLanding(page);
  await expect(page.locator("html")).toHaveAttribute("lang", "uz");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Har bir reys nazoratda");
  await expect(page.getByTestId("brand")).toHaveText("Yo'lnoma");
});

test("switches to Russian and keeps the choice after a reload", async ({ page }) => {
  await openLanding(page);
  await page.getByTestId("locale-ru").click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Каждый рейс под контролем");
  await expect(page.locator("html")).toHaveAttribute("lang", "ru");

  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Каждый рейс под контролем");
});

test("switches the theme to dark and keeps it after a reload", async ({ page }) => {
  await openLanding(page);
  await page.getByTestId("theme-dark").click();
  await expect(page.locator("html")).toHaveClass(/dark/);

  await page.reload();
  await expect(page.locator("html")).toHaveClass(/dark/);

  await page.getByTestId("theme-light").click();
  await expect(page.locator("html")).not.toHaveClass(/dark/);
});

test("does not scroll sideways", async ({ page }) => {
  await openLanding(page);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
});