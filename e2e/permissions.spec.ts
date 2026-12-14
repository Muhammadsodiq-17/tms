import { randomBytes } from "node:crypto";
import { expect, test, type BrowserContext } from "@playwright/test";
import { SESSION_COOKIE } from "../src/lib/auth-paths";
import { isDefaultAllowed } from "../src/server/permissions/defaults";
import { apiJson, describeResult, errorCode } from "./helpers/api";
import {
  connectServices,
  disconnectServices,
  ensureCatalog,
  grantRole,
  seedCompany,
  seedUser,
  type E2eServices,
} from "./helpers/seed";
import { servicesReachable } from "./helpers/services";

/*
 * A STAFF user who may see orders but has no finance or report rights cannot open those pages or call their
 * APIs, whether to read or to change. The STAFF rights are written explicitly (ORDERS VIEW only) so the test
 * does not depend on defaults; a separate pure test checks that the seeded defaults deny STAFF the same areas.
 * The OWNER of the same company reaches the same routes, so a 403 means "denied", not "route missing".
 */

test.describe("the default matrix", () => {
  test("denies STAFF every finance and report action", () => {
    for (const area of ["FINANCE", "REPORTS"] as const) {
      for (const action of ["VIEW", "EDIT", "DELETE"] as const) {
        expect(isDefaultAllowed("STAFF", area, action), `${area}/${action}`).toBe(false);
      }
    }
  });
});

interface Fixture {
  companyId: string;
  ownerToken: string;
  staffToken: string;
  clientName: string;
  clientId: string;
  invoiceNumber: string;
  invoiceId: string;
  paymentId: string;
}

async function seedFixture(services: E2eServices, suffix: string): Promise<Fixture> {
  const { prisma } = services;
  const company = await seedCompany(services, `perm-${suffix}`);
  const staff = await seedUser(services, company.companyId, "STAFF", "E2E Staff");
  await grantRole(prisma, company.companyId, "STAFF", [{ area: "ORDERS", action: "VIEW" }]);

  const clientName = `Perm client ${suffix}`;
  const invoiceNumber = `INV-PERM-${suffix}`;
  const client = await prisma.client.create({ data: { companyId: company.companyId, name: clientName } });
  const invoice = await prisma.invoice.create({
    data: {
      companyId: company.companyId,
      number: invoiceNumber,
      clientId: client.id,
      status: "SENT",
      currency: "UZS",
      issueDate: new Date(),
      subtotalMinor: 1_000_000n,
      totalMinor: 1_000_000n,
    },
  });
  await prisma.invoiceItem.create({
    data: {
      companyId: company.companyId,
      invoiceId: invoice.id,
      description: "Freight",
      unitPriceMinor: 1_000_000n,
      totalMinor: 1_000_000n,
    },
  });
  const payment = await prisma.payment.create({
    data: {
      companyId: company.companyId,
      invoiceId: invoice.id,
      amountMinor: 100_000n,
      currency: "UZS",
      appliedMinor: 100_000n,
      method: "CASH",
      paidAt: new Date(),
    },
  });

  return {
    companyId: company.companyId,
    ownerToken: company.ownerToken,
    staffToken: staff.token,
    clientName,
    clientId: client.id,
    invoiceNumber,
    invoiceId: invoice.id,
    paymentId: payment.id,
  };
}

async function signInAs(context: BrowserContext, baseURL: string | undefined, token: string): Promise<void> {
  await context.clearCookies();
  await context.addCookies([{ name: SESSION_COOKIE, value: token, url: baseURL ?? "" }]);
}

test.describe("a STAFF user without finance and report rights", () => {
  let services: E2eServices | undefined;
  let fixture: Fixture | undefined;

  test.beforeAll(async () => {
    if (!(await servicesReachable())) {
      test.skip(true, "needs postgres and redis: run npm run db:up");
    }
    services = connectServices();
    await ensureCatalog(services.prisma);
    fixture = await seedFixture(services, randomBytes(4).toString("hex"));
  });

  test.afterAll(async () => {
    await disconnectServices(services);
  });

  function ready(): { services: E2eServices; fixture: Fixture } {
    if (services === undefined || fixture === undefined) throw new Error("the fixture is not ready");
    return { services, fixture };
  }

  test("the owner reaches the routes and STAFF reaches what the matrix allows (controls)", async ({ page, context, baseURL }) => {
    const { fixture: f } = ready();

    await signInAs(context, baseURL, f.ownerToken);
    await page.goto("/orders");
    for (const path of ["/api/invoices", "/api/payments", "/api/reports/dashboard"]) {
      const result = await apiJson(page, "GET", path);
      expect(result.status, `owner ${path}: ${describeResult(result)}`).toBe(200);
    }

    await signInAs(context, baseURL, f.staffToken);
    await page.goto("/orders");
    await expect(page).not.toHaveURL(/\/login/);
    const orders = await apiJson(page, "GET", "/api/orders");
    expect(orders.status, `staff /api/orders: ${describeResult(orders)}`).toBe(200);

    const matrix = await apiJson(page, "GET", "/api/permissions");
    expect(matrix.status).toBe(403);
    expect(errorCode(matrix)).toBe("FORBIDDEN");
  });

  test("cannot open the finance and report pages", async ({ page, context, baseURL }) => {
    const { fixture: f } = ready();
    await signInAs(context, baseURL, f.staffToken);

    for (const path of ["/invoices", "/payments", "/dashboard"]) {
      await page.goto(path);
      await expect(page, `${path} must not send a signed-in user to the login page`).not.toHaveURL(/\/login/);
      const html = await page.content();
      expect(html, `${path} leaked the client name`).not.toContain(f.clientName);
      expect(html, `${path} leaked the invoice number`).not.toContain(f.invoiceNumber);
      for (const testId of ["invoice-card", "payment-card", "finance", "payments", "kpi-activeTrips"]) {
        await expect(page.getByTestId(testId), `${path} shows ${testId}`).toHaveCount(0);
      }
    }
  });

  test("cannot read the finance and report APIs", async ({ page, context, baseURL }) => {
    const { fixture: f } = ready();
    await signInAs(context, baseURL, f.staffToken);
    await page.goto("/orders");

    const forbidden = [
      "/api/invoices",
      `/api/invoices/${f.invoiceId}`,
      `/api/invoices/${f.invoiceId}/pdf`,
      "/api/payments",
      "/api/payments/summary",
      `/api/payments/${f.paymentId}`,
      "/api/reports/dashboard",
      "/api/reports/export?format=xlsx",
    ];
    for (const path of forbidden) {
      const result = await apiJson(page, "GET", path);
      expect(result.status, `${path}: ${describeResult(result)}`).toBe(403);
      expect(errorCode(result), path).toBe("FORBIDDEN");
      const text = JSON.stringify(result.body);
      expect(text, `${path} leaked the client name`).not.toContain(f.clientName);
      expect(text, `${path} leaked the invoice number`).not.toContain(f.invoiceNumber);
    }

    // These two may be gated by an add-on before the matrix; either way the data must stay closed.
    for (const path of ["/api/reports/trip-profit", "/api/reports/analytics"]) {
      const result = await apiJson(page, "GET", path);
      expect([402, 403], `${path}: ${describeResult(result)}`).toContain(result.status);
    }
  });

  test("cannot change anything in finance", async ({ page, context, baseURL }) => {
    const { services: s, fixture: f } = ready();
    await signInAs(context, baseURL, f.staffToken);
    await page.goto("/orders");

    const today = new Date().toISOString().slice(0, 10);
    const writes: Array<{ method: "POST" | "PATCH"; path: string; body?: unknown }> = [
      {
        method: "POST",
        path: "/api/invoices",
        body: { clientId: f.clientId, currency: "UZS", issueDate: today, items: [{ kind: "line", description: "x", quantity: 1, unitPriceMinor: "1000" }] },
      },
      { method: "PATCH", path: `/api/invoices/${f.invoiceId}`, body: { notes: "changed by staff" } },
      { method: "POST", path: `/api/invoices/${f.invoiceId}/send` },
      { method: "POST", path: `/api/invoices/${f.invoiceId}/void`, body: { reason: "staff" } },
      { method: "POST", path: `/api/invoices/${f.invoiceId}/payments`, body: { amountMinor: "1000", currency: "UZS", method: "CASH" } },
      { method: "POST", path: `/api/payments/${f.paymentId}/void`, body: { reason: "staff" } },
    ];
    for (const write of writes) {
      const result = await apiJson(page, write.method, write.path, write.body);
      expect(result.status, `${write.method} ${write.path}: ${describeResult(result)}`).toBe(403);
      expect(errorCode(result), `${write.method} ${write.path}`).toBe("FORBIDDEN");
    }

    const invoice = await s.prisma.invoice.findUniqueOrThrow({ where: { id: f.invoiceId } });
    expect(invoice.status).toBe("SENT");
    expect(invoice.notes).toBeNull();
    expect(await s.prisma.invoice.count({ where: { companyId: f.companyId } })).toBe(1);
    const payments = await s.prisma.payment.findMany({ where: { companyId: f.companyId } });
    expect(payments).toHaveLength(1);
    expect(payments[0]?.voidedAt).toBeNull();
  });
});