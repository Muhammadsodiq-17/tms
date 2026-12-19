import { createConnection } from "node:net";
import { expect, test } from "@playwright/test";
import { SESSION_COOKIE } from "../src/lib/auth-paths";

/*
 * Invoices and payments, end to end.
 *
 * Part 1 needs no database: anonymous visitors are sent to the login page and anonymous API calls get 401.
 * Part 2 needs a running Postgres and Redis. It skips itself unless both servers answer on TCP. It seeds its
 * own company with an ACTIVE OWNER and a session through e2e/helpers/seed, so it needs no session token from
 * the environment and no existing data. The seeded company stays in the e2e database; the specs themselves only read.
 * When CI is set, a missing prerequisite FAILS part 2 instead of skipping it, so the block cannot silently
 * stop running.
 */

const ROUTES_GET = [
  "/api/invoices",
  "/api/invoices/invoice_1",
  "/api/invoices/invoice_1/pdf",
  "/api/payments",
  "/api/payments/summary",
  "/api/payments/payment_1",
];

test.describe("anonymous visitors", () => {
  for (const path of ["/invoices", "/invoices/new", "/invoices/invoice_1", "/payments"]) {
    test(`${path} redirects to the login page`, async ({ page }) => {
      await page.goto(path);
      await expect(page).toHaveURL(new RegExp(`/login\\?next=${encodeURIComponent(path).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`));
      await expect(page.getByTestId("login-form")).toBeVisible();
    });
  }

  test("every finance read route answers 401", async ({ request }) => {
    for (const path of ROUTES_GET) {
      const response = await request.get(path);
      expect(response.status(), path).toBe(401);
      expect(await response.json(), path).toEqual({ error: { code: "UNAUTHENTICATED" } });
    }
  });

  test("every finance write route answers 401 and changes nothing", async ({ request }) => {
    const calls = [
      request.post("/api/invoices", { data: { clientId: "client_1", currency: "UZS", issueDate: "2026-11-25", items: [] } }),
      request.patch("/api/invoices/invoice_1", { data: { notes: "x" } }),
      request.post("/api/invoices/invoice_1/send"),
      request.post("/api/invoices/invoice_1/void", { data: { reason: "Xato" } }),
      request.post("/api/invoices/invoice_1/payments", { data: { amountMinor: "1000", currency: "UZS", method: "CASH" } }),
      request.post("/api/payments/payment_1/void", { data: { reason: "Xato" } }),
    ];
    const statuses = (await Promise.all(calls)).map((response) => response.status());
    expect(statuses).toEqual([401, 401, 401, 401, 401, 401]);
  });
});

async function reachable(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = createConnection({ host, port, timeout: 1500 });
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("timeout", () => {
      socket.destroy();
      resolve(false);
    });
    socket.once("error", () => resolve(false));
  });
}

function endpoint(url: string | undefined, fallbackPort: number): { host: string; port: number } {
  try {
    const parsed = new URL(url ?? "");
    return { host: parsed.hostname === "" ? "localhost" : parsed.hostname, port: parsed.port === "" ? fallbackPort : Number(parsed.port) };
  } catch {
    return { host: "localhost", port: fallbackPort };
  }
}

/** Null when everything part 2 needs is there; otherwise the reason to skip. */
async function missingForSignedIn(): Promise<string | null> {
  const database = endpoint(process.env.DATABASE_URL, 5432);
  const redis = endpoint(process.env.REDIS_URL, 6379);
  if (!(await reachable(database.host, database.port))) return `Postgres is not reachable at ${database.host}:${database.port}`;
  if (!(await reachable(redis.host, redis.port))) return `Redis is not reachable at ${redis.host}:${redis.port}`;
  return null;
}

test.describe("signed-in company owner", () => {
  let skipReason: string | null = null;
  let ownerToken = "";
  let disconnect: (() => Promise<void>) | undefined;

  test.beforeAll(async () => {
    skipReason = await missingForSignedIn();
    // Locally a missing server skips part 2. In CI that would hide the whole block, so it fails loudly.
    if (skipReason !== null && (process.env.CI ?? "") !== "") {
      throw new Error(`Signed-in finance specs cannot run in CI: ${skipReason}`);
    }
    if (skipReason !== null) return;

    // Loaded here so part 1 stays free of Prisma and Redis.
    const seed = await import("./helpers/seed");
    const services = seed.connectServices();
    disconnect = () => seed.disconnectServices(services);
    await seed.ensureCatalog(services.prisma);
    ownerToken = (await seed.seedCompany(services, `finance ${Date.now()}`)).ownerToken;
  });

  test.afterAll(async () => {
    await disconnect?.();
  });

  test.beforeEach(async ({ context, baseURL }) => {
    test.skip(skipReason !== null, skipReason ?? "");
    await context.addCookies([{ name: SESSION_COOKIE, value: ownerToken, url: baseURL ?? "http://localhost:3100" }]);
  });

  test("the invoices page opens", async ({ page }) => {
    const response = await page.goto("/invoices");
    expect(response?.status()).toBe(200);
    await expect(page).toHaveURL(/\/invoices$/);
    await expect(page.getByTestId("login-form")).toHaveCount(0);
  });

  test("the new invoice form shows a live preview and refuses to save without a client", async ({ page }) => {
    const response = await page.goto("/invoices/new");
    expect(response?.status()).toBe(200);
    await expect(page.getByTestId("invoice-form")).toBeVisible();
    await expect(page.getByTestId("inv-preview-total")).toBeVisible();

    await page.getByTestId("inv-line-desc-0").fill("Ombor xizmati");
    await page.getByTestId("inv-line-qty-0").fill("2");
    await page.getByTestId("inv-line-price-0").fill("1000");
    await page.getByTestId("inv-tax").fill("12");
    await expect(page.getByTestId("inv-preview-subtotal")).toContainText("2");
    await expect(page.getByTestId("inv-preview-total")).not.toHaveText(await page.getByTestId("inv-preview-subtotal").innerText());

    let created = 0;
    page.on("request", (request) => {
      if (request.method() === "POST" && request.url().endsWith("/api/invoices")) created += 1;
    });
    await page.getByTestId("inv-submit").click();
    await expect(page.getByTestId("inv-error")).toBeVisible();
    expect(created).toBe(0);
  });

  test("a tax rate above 100 is flagged in the preview before anything is sent", async ({ page }) => {
    await page.goto("/invoices/new");
    await page.getByTestId("inv-tax").fill("101");
    await expect(page.getByTestId("inv-preview-total")).toHaveCount(0);
  });

  test("an unknown invoice is a 404", async ({ page }) => {
    const response = await page.goto("/invoices/invoice_does_not_exist");
    expect(response?.status()).toBe(404);
  });

  test("the payments page opens without a login redirect", async ({ page }) => {
    const response = await page.goto("/payments");
    expect(response?.status()).toBe(200);
    await expect(page).toHaveURL(/\/payments$/);
    await expect(page.getByRole("heading").first()).toBeVisible();
  });

  test("the report API keeps every currency in its own block", async ({ page }) => {
    const response = await page.context().request.get("/api/payments/summary");
    expect(response.status()).toBe(200);
    const body = (await response.json()) as { period: { from: string; to: string }; rows: unknown[]; byCurrency: Array<{ currency: string }> };
    expect(body.period.from).toMatch(/^\d{4}-\d{2}-01$/);
    const currencies = body.byCurrency.map((block) => block.currency);
    expect(new Set(currencies).size).toBe(currencies.length);
  });

  test("the lists reject nonsense filters with 400", async ({ page }) => {
    const request = page.context().request;
    expect((await request.get("/api/invoices?status=WEIRD")).status()).toBe(400);
    expect((await request.get("/api/payments?from=2026-13-01")).status()).toBe(400);
    expect((await request.get("/api/payments/summary?from=2026-01-01")).status()).toBe(400);
  });

  test("a made-up session cookie is sent back to the login page", async ({ context, page, baseURL }) => {
    await context.clearCookies();
    await context.addCookies([{ name: SESSION_COOKIE, value: "not-a-real-session", url: baseURL ?? "http://localhost:3100" }]);
    await page.goto("/invoices");
    await expect(page).toHaveURL(/\/login/);
  });
});