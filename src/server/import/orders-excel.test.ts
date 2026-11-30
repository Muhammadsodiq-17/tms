import type { ImportLookups } from "@/server/orders/ports";
import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { TENANT_ROLES, isDefaultAllowed } from "@/server/permissions/defaults";
import { json } from "../../../tests/helpers/domain";
import { buildXlsx, createOrdersWorld, day, uploadRequest, type OrdersWorld, type Setup } from "../../../tests/helpers/orders";
import { IMPORT_COLUMNS, MAX_IMPORT_BYTES, MAX_IMPORT_ROWS, buildOrdersTemplate, parseCellDate, readOrdersWorkbook, validateImportRows } from "./orders-excel";

interface PreviewJson {
  jobId: string;
  total: number;
  valid: number;
  invalid: number;
  errors: Array<{ row: number; field: string; code: string }>;
  rows: Array<{ row: number; ok: boolean }>;
}
const preview = async (ow: OrdersWorld, s: Setup, rows: Array<Record<string, string | number | Date>>, cookie: string | null = s.cookie) =>
  ow.dispatch(uploadRequest("/api/orders/import/preview", await buildXlsx(rows), cookie ?? undefined));
const commit = (ow: OrdersWorld, s: Setup, jobId: string, extra: Record<string, unknown> = {}, cookie = s.cookie) =>
  ow.call("POST", "/api/orders/import/commit", { cookie, body: { jobId, ...extra } });
const errorCode = async (response: Response): Promise<string> => (await json<{ error: { code: string } }>(response)).error.code;

async function setup() {
  const ow = await createOrdersWorld();
  const a = await ow.setup("A", "+998900000001");
  const b = await ow.setup("B", "+998900000002");
  return { ow, a, b };
}
const row = (overrides: Record<string, string | number | Date> = {}): Record<string, string | number | Date> => ({
  type: "LOCAL", client: "A Client", cargo_category: "GENERAL", cargo_description: "Konteyner", weight_kg: 10000, price: "1 500 000",
  currency: "UZS", origin_city: "Toshkent", destination_city: "Samarqand", planned_pickup: "2026-12-01 08:00", planned_delivery: "2026-12-02 08:00", ...overrides,
});

describe("template", () => {
  it("has every column as a header and a help sheet, and can be read back as an empty import", async () => {
    const bytes = await buildOrdersTemplate();
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(Buffer.from(bytes as never) as never);

    expect(workbook.worksheets.map((s) => s.name)).toEqual(["Orders", "Help"]);
    expect((workbook.getWorksheet("Orders")?.getRow(1).values as unknown[]).slice(1)).toEqual([...IMPORT_COLUMNS]);
    await expect(readOrdersWorkbook(bytes)).rejects.toMatchObject({ status: 400, code: "IMPORT_EMPTY" });
  });

  it("is served as an xlsx download", async () => {
    const { ow, a } = await setup();
    const response = await ow.call("GET", "/api/orders/import/template", { cookie: a.cookie });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("spreadsheetml");
    expect(response.headers.get("content-disposition")).toContain("orders-template.xlsx");
    expect(new Uint8Array(await response.arrayBuffer())[0]).toBe(0x50);
  });
});

describe("dates", () => {
  it.each([
    ["2026-12-01 08:00", "start", "2026-12-01T03:00:00.000Z"],
    ["01.12.2026 08:30", "start", "2026-12-01T03:30:00.000Z"],
    ["2026-12-01T23:15", "end", "2026-12-01T18:15:00.000Z"],
    ["2026-12-01", "start", "2026-11-30T19:00:00.000Z"],
    ["2026-12-01", "end", "2026-12-01T18:59:00.000Z"],
    ["01.12.2026", "end", "2026-12-01T18:59:00.000Z"],
  ] as const)("reads %j (%s) as Tashkent time", (text, edge, expected) => {
    expect(parseCellDate(text, edge)).toBe(expected);
  });

  it("reads Excel date cells and serial numbers as wall-clock Tashkent time", () => {
    expect(parseCellDate(new Date(Date.UTC(2026, 11, 1, 8, 0)), "start")).toBe("2026-12-01T03:00:00.000Z");
    expect(parseCellDate(new Date(Date.UTC(2026, 11, 1)), "end")).toBe("2026-12-01T18:59:00.000Z");
    expect(parseCellDate(46_357.5, "start")).toBe(parseCellDate(new Date(Date.UTC(2026, 11, 1, 12, 0)), "start"));
  });

  it.each(["", "tomorrow", "2026-02-30", "2026-12-01 25:00", "31.13.2026", "2026-12-01 08:60"])("rejects %j", (text) => {
    expect(parseCellDate(text, "start")).toBeNull();
  });
});

describe("limits", () => {
  it("rejects files that are too large, not xlsx or unreadable", async () => {
    const huge = new Uint8Array(MAX_IMPORT_BYTES + 1);
    huge[0] = 0x50;
    huge[1] = 0x4b;
    await expect(readOrdersWorkbook(huge)).rejects.toMatchObject({ status: 413, code: "IMPORT_TOO_LARGE" });
    await expect(readOrdersWorkbook(new TextEncoder().encode("a,b\n1,2"))).rejects.toMatchObject({ status: 400, code: "IMPORT_INVALID_FILE" });
    await expect(readOrdersWorkbook(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]))).rejects.toMatchObject({ code: "IMPORT_INVALID_FILE" });
  });

  it("rejects too many rows and missing columns", async () => {
    const rows = Array.from({ length: MAX_IMPORT_ROWS + 1 }, () => row());
    await expect(readOrdersWorkbook(await buildXlsx(rows))).rejects.toMatchObject({ status: 400, code: "IMPORT_TOO_MANY_ROWS" });
    expect((await readOrdersWorkbook(await buildXlsx(rows.slice(0, MAX_IMPORT_ROWS)))).length).toBe(MAX_IMPORT_ROWS);
    const headers = IMPORT_COLUMNS.filter((column) => column !== "price" && column !== "currency");
    await expect(readOrdersWorkbook(await buildXlsx([row()], headers))).rejects.toMatchObject({ code: "IMPORT_MISSING_COLUMNS", details: { columns: ["price", "currency"] } });
  });

  it("is limited through the API too: wrong extension, no file, wrong content type and oversized uploads", async () => {
    const { ow, a } = await setup();
    const bytes = await buildXlsx([row()]);
    expect(await errorCode(await ow.dispatch(uploadRequest("/api/orders/import/preview", bytes, a.cookie, "orders.csv")))).toBe("IMPORT_INVALID_FILE");
    const empty = new Request("http://localhost:3000/api/orders/import/preview", { method: "POST", headers: { cookie: a.cookie, origin: "http://localhost:3000" }, body: new FormData() });
    expect((await ow.dispatch(empty)).status).toBe(400);
    expect((await ow.call("POST", "/api/orders/import/preview", { cookie: a.cookie, body: {} })).status).toBe(415);
    const big = new Uint8Array(MAX_IMPORT_BYTES + 10);
    expect((await ow.dispatch(uploadRequest("/api/orders/import/preview", big, a.cookie))).status).toBe(413);
  });
});

describe("row validation", () => {
  const lookups: ImportLookups = {
    clients: [
      { id: "c1", name: "Alpha Trans", tin: "123456789", isActive: true },
      { id: "c2", name: "Dup", tin: null, isActive: true },
      { id: "c3", name: "dup", tin: null, isActive: true },
      { id: "c4", name: "Old", tin: null, isActive: false },
    ],
    categories: [
      { id: "k1", code: "GENERAL", name: "Umumiy yuk", nameRu: "Генеральный груз", nameEn: "General cargo", isActive: true },
      { id: "k2", code: "OLD", name: "Eski", nameRu: null, nameEn: null, isActive: false },
    ],
  };
  const validate = (cells: Record<string, string | number | Date>, index = 2) =>
    validateImportRows([{ row: index, cells: cells as never }], lookups);

  it("accepts a valid row and finds clients by name or TIN and categories by code or any name", () => {
    expect(validate(row({ client: "Alpha Trans", cargo_category: "general" })).errors).toEqual([]);
    expect(validate(row({ client: "123456789", cargo_category: "Umumiy yuk" })).valid).toHaveLength(1);
    expect(validate(row({ client: "alpha trans", cargo_category: "General cargo" })).valid).toHaveLength(1);
    const ok = validate(row({ client: "Alpha Trans", cargo_category: "GENERAL" })).valid[0];
    expect(ok?.data).toMatchObject({ clientId: "c1", cargoCategoryId: "k1", priceMinor: "150000000", currency: "UZS", weightKg: 10000, plannedPickupAt: "2026-12-01T03:00:00.000Z" });
  });

  it.each([
    [{ type: "" }, "type", "REQUIRED"],
    [{ type: "OTHER" }, "type", "INVALID_VALUE"],
    [{ client: "Nobody" }, "client", "NOT_FOUND"],
    [{ client: "Old" }, "client", "NOT_FOUND"],
    [{ client: "Dup" }, "client", "AMBIGUOUS"],
    [{ cargo_category: "Eski" }, "cargo_category", "NOT_FOUND"],
    [{ weight_kg: "12abc" }, "weight_kg", "INVALID_VALUE"],
    [{ weight_kg: 12.5 }, "weight_kg", "INVALID_VALUE"],
    [{ volume_m3: "1.234" }, "volume_m3", "INVALID_VALUE"],
    [{ price: "abc" }, "price", "INVALID_PRICE"],
    [{ price: 0 }, "price", "INVALID_PRICE"],
    [{ price: "1,2345" }, "price", "INVALID_PRICE"],
    [{ currency: "GBP" }, "currency", "INVALID_VALUE"],
    [{ planned_pickup: "soon" }, "planned_pickup", "INVALID_DATE"],
    [{ planned_delivery: "2026-11-30 08:00" }, "planned_delivery", "BEFORE_PICKUP"],
    [{ border_crossing: "Gisht Kuprik" }, "border_crossing", "NOT_ALLOWED_FOR_LOCAL"],
    [{ destination_country: "KZ" }, "destination_country", "LOCAL_MUST_BE_UZ"],
    [{ type: "INTERNATIONAL", destination_country: "KZ", cmr_number: "C1" }, "border_crossing", "REQUIRED"],
    [{ type: "INTERNATIONAL", destination_country: "KZ", border_crossing: "X" }, "cmr_number", "REQUIRED"],
    [{ type: "INTERNATIONAL", border_crossing: "X", cmr_number: "C1" }, "destination_country", "REQUIRED"],
    [{ type: "INTERNATIONAL", destination_country: "UZ", border_crossing: "X", cmr_number: "C1" }, "destination_country", "SAME_COUNTRY"],
  ])("reports %j as %s %s", (change, field, code) => {
    const result = validate(row({ client: "Alpha Trans", cargo_category: "GENERAL", ...change }));
    expect(result.valid).toEqual([]);
    expect(result.errors).toContainEqual({ row: 2, field, code });
  });

  it("reports every problem of a row at once and keeps good rows apart from bad ones", () => {
    const result = validateImportRows(
      [{ row: 2, cells: row() as never }, { row: 3, cells: row({ client: "Nobody", price: "x", planned_pickup: "soon" }) as never }, { row: 4, cells: row() as never }],
      lookups,
    );
    expect(result.valid.map((r) => r.row)).toEqual([]);
    const fixed = validateImportRows([{ row: 2, cells: row({ client: "Alpha Trans" }) as never }, { row: 3, cells: row({ client: "Nobody", price: "x", planned_pickup: "soon" }) as never }], lookups);
    expect(fixed.valid.map((r) => r.row)).toEqual([2]);
    expect(fixed.errors.filter((e) => e.row === 3).map((e) => e.field).sort()).toEqual(["client", "planned_pickup", "price"]);
    expect(fixed.preview.map((p) => [p.row, p.ok])).toEqual([[2, true], [3, false]]);
  });
});

describe("preview and commit", () => {
  it("previews without creating anything, then creates every order in one go with contiguous numbers and CREATED events", async () => {
    const { ow, a } = await setup();
    await ow.create(a);
    const response = await preview(ow, a, [row({ client: "A Client" }), row({ client: "A Client", price: 2_000_000, currency: "USD" }), row({ client: "A Client", type: "INTERNATIONAL", destination_country: "kz", border_crossing: "Gisht Kuprik", cmr_number: "C-5" })]);
    expect(response.status).toBe(201);
    const body = await json<PreviewJson>(response);
    expect(body).toMatchObject({ total: 3, valid: 3, invalid: 0, errors: [] });
    expect(ow.allOrders(a.companyId)).toHaveLength(1);
    expect(ow.jobStatus(body.jobId)).toBe("PENDING");

    const done = await commit(ow, a, body.jobId);
    expect(done.status).toBe(200);
    expect(await done.json()).toEqual({ created: 3 });
    const created = ow.allOrders(a.companyId).filter((o) => o.number !== "2026-000001");
    expect(created.map((o) => o.number)).toEqual(["2026-000002", "2026-000003", "2026-000004"]);
    expect(created.map((o) => ow.events(o.id).map((e) => e.type))).toEqual([["CREATED"], ["CREATED"], ["CREATED"]]);
    expect(created.every((o) => o.companyId === a.companyId && o.status === "NEW")).toBe(true);
    expect(created.find((o) => o.fields.currency === "USD")?.fields.priceMinor).toBe(200_000_000n);
    expect(ow.jobStatus(body.jobId)).toBe("COMPLETED");
    expect(ow.cw.dw.world.auditLog.at(-1)).toMatchObject({ action: "orders.import", companyId: a.companyId, after: { created: 3, skipped: 0 } });
  });

  it("refuses to commit a file with errors, creates nothing, and shows the row errors in the preview", async () => {
    const { ow, a } = await setup();
    const body = await json<PreviewJson>(await preview(ow, a, [row({ client: "A Client" }), row({ client: "Nobody" })]));
    expect(body).toMatchObject({ total: 2, valid: 1, invalid: 1 });
    expect(body.errors).toEqual([{ row: 3, field: "client", code: "NOT_FOUND" }]);
    const refused = await commit(ow, a, body.jobId);
    expect(refused.status).toBe(409);
    expect(await errorCode(refused)).toBe("IMPORT_HAS_ERRORS");
    expect(ow.allOrders(a.companyId)).toHaveLength(0);
    expect(ow.jobStatus(body.jobId)).toBe("PENDING");
  });

  it("imports only the valid rows with skipInvalid", async () => {
    const { ow, a } = await setup();
    const body = await json<PreviewJson>(await preview(ow, a, [row({ client: "Nobody" }), row({ client: "A Client" })]));
    expect((await commit(ow, a, body.jobId, { skipInvalid: true })).status).toBe(200);
    expect(ow.allOrders(a.companyId).map((o) => o.number)).toEqual(["2026-000001"]);
  });

  it("can be committed once only, even when two requests race", async () => {
    const { ow, a } = await setup();
    const body = await json<PreviewJson>(await preview(ow, a, [row({ client: "A Client" })]));
    const results = await Promise.all([commit(ow, a, body.jobId), commit(ow, a, body.jobId), commit(ow, a, body.jobId)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409]);
    expect(ow.allOrders(a.companyId)).toHaveLength(1);
    expect(await errorCode(await commit(ow, a, body.jobId))).toBe("IMPORT_NOT_PENDING");
  });

  it("fails as a whole when a client was archived after the preview, and expires after 24 hours", async () => {
    const { ow, a } = await setup();
    const stale = await json<PreviewJson>(await preview(ow, a, [row({ client: "A Client" }), row({ client: "A Client" })]));
    const client = await ow.cw.dw.deps.clients.update(a.companyId, a.clientId, { isActive: false });
    expect(client?.isActive).toBe(false);
    const failed = await commit(ow, a, stale.jobId);
    expect(failed.status).toBe(409);
    expect(await errorCode(failed)).toBe("IMPORT_STALE");
    expect(ow.allOrders(a.companyId)).toHaveLength(0);
    expect(ow.jobStatus(stale.jobId)).toBe("FAILED");

    await ow.cw.dw.deps.clients.update(a.companyId, a.clientId, { isActive: true });
    const old = await json<PreviewJson>(await preview(ow, a, [row({ client: "A Client" })]));
    ow.clock.value += 24 * 3_600_000 + 1000;
    expect(await errorCode(await commit(ow, a, old.jobId))).toBe("IMPORT_EXPIRED");
  });

  it("validates the commit body", async () => {
    const { ow, a } = await setup();
    expect((await ow.call("POST", "/api/orders/import/commit", { cookie: a.cookie, body: {} })).status).toBe(400);
    expect((await commit(ow, a, "job_missing")).status).toBe(404);
    expect((await ow.call("POST", "/api/orders/import/commit", { cookie: a.cookie, body: { jobId: "job_1", companyId: "x" } })).status).toBe(400);
  });
});

describe("permissions and tenant isolation", () => {
  it.each(TENANT_ROLES)("%s may import only with ORDERS EDIT, and a driver never", async (role) => {
    const { ow, a } = await setup();
    const index = TENANT_ROLES.indexOf(role);
    const cookie = role === "OWNER" ? a.cookie : (await ow.login(a.companyId, role, `+99890600000${index}`)).cookie;
    const expected = role !== "DRIVER" && isDefaultAllowed(role, "ORDERS", "EDIT") ? 201 : 403;
    expect((await preview(ow, a, [row({ client: "A Client" })], cookie)).status).toBe(expected);
  });

  it("answers 401 without a session", async () => {
    const { ow, a } = await setup();
    expect((await preview(ow, a, [row()], null)).status).toBe(401);
    expect((await ow.call("POST", "/api/orders/import/commit", { body: { jobId: "j" } })).status).toBe(401);
  });

  it("company A cannot commit company B's job, and B's file cannot use A's clients", async () => {
    const { ow, a, b } = await setup();
    const job = await json<PreviewJson>(await preview(ow, a, [row({ client: "A Client" })]));
    expect((await commit(ow, b, job.jobId)).status).toBe(404);
    expect(ow.allOrders(a.companyId)).toHaveLength(0);
    const cross = await json<PreviewJson>(await preview(ow, b, [row({ client: "A Client" })]));
    expect(cross.errors).toContainEqual({ row: 2, field: "client", code: "NOT_FOUND" });
    const own = await json<PreviewJson>(await preview(ow, b, [row({ client: "B Client" })]));
    await commit(ow, b, own.jobId);
    expect(ow.allOrders(a.companyId)).toHaveLength(0);
    expect(ow.allOrders(b.companyId)).toHaveLength(1);
    void day;
  });
});