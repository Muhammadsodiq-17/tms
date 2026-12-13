import { connect } from "node:net";
import { expect, test } from "@playwright/test";

function databaseReachable(): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host: "localhost", port: 5432 });
    const done = (ok: boolean): void => {
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(1000, () => done(false));
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
  });
}

test.beforeEach(async () => {
  test.skip(!(await databaseReachable()), "e2e database is not reachable");
});

test("payroll is closed to signed-out visitors", async ({ page, request }) => {
  await page.goto("/payroll");
  expect(new URL(page.url()).pathname).not.toBe("/payroll");
  expect((await request.get("/api/payroll")).status()).toBe(401);
});