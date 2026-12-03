import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createDocumentsWorld, json, PDF_BYTES } from "../../../tests/helpers/documents";
import type { PublicDocumentFacts } from "./ports";
import { isExpiredAt, isQrToken, lookupPublicView, toPublicView } from "./verify";

const NOW = new Date(Date.UTC(2026, 10, 25, 12));
const facts = (overrides: Partial<PublicDocumentFacts> = {}): PublicDocumentFacts => ({
  type: "OTHER", expiresAt: null, companyName: "Namuna Yuk", orderNumber: null, orderCmrNumber: null, invoiceNumber: null, invoiceStatus: null, ...overrides,
});
const errorCode = async (response: Response): Promise<string> => (await json<{ error: { code: string } }>(response)).error.code;

describe("toPublicView", () => {
  it("shows the CMR number for CMR, the order number for TTN, the invoice number for INVOICE and none for the rest", () => {
    const base = { orderNumber: "2026-000007", orderCmrNumber: "CMR-77", invoiceNumber: "INV-2026-0003" };
    expect(toPublicView(facts({ ...base, type: "CMR" }), NOW).number).toBe("CMR-77");
    expect(toPublicView(facts({ ...base, type: "TTN" }), NOW).number).toBe("2026-000007");
    expect(toPublicView(facts({ ...base, type: "INVOICE" }), NOW).number).toBe("INV-2026-0003");
    for (const type of ["POD", "CONTRACT", "CUSTOMS", "VEHICLE_REGISTRATION", "DRIVER_LICENSE", "INSURANCE", "OTHER"] as const) {
      expect(toPublicView(facts({ ...base, type }), NOW).number, type).toBeNull();
    }
  });

  it("is valid through the whole expiry day and expired from the next day", () => {
    const expiresAt = new Date(Date.UTC(2026, 10, 25));
    expect(toPublicView(facts({ expiresAt }), new Date(Date.UTC(2026, 10, 25, 23, 59, 59))).status).toBe("VALID");
    expect(toPublicView(facts({ expiresAt }), new Date(Date.UTC(2026, 10, 26))).status).toBe("EXPIRED");
    expect(toPublicView(facts({ expiresAt: null }), NOW)).toMatchObject({ status: "VALID", expiresOn: null });
    expect(isExpiredAt(null, NOW)).toBe(false);
  });

  it("marks a document of a voided invoice as VOIDED, even before its expiry", () => {
    expect(toPublicView(facts({ type: "INVOICE", invoiceStatus: "VOID", invoiceNumber: "INV-1" }), NOW).status).toBe("VOIDED");
    expect(toPublicView(facts({ type: "INVOICE", invoiceStatus: "PAID", invoiceNumber: "INV-1" }), NOW).status).toBe("VALID");
  });

  it("returns exactly five fields and drops anything extra it is handed", () => {
    const polluted = { ...facts({ type: "TTN", orderNumber: "N-1" }), title: "Karimov pasporti", notes: "secret", priceMinor: 5n, clientName: "Secret LLC" };
    const view = toPublicView(polluted, NOW);
    expect(Object.keys(view).sort()).toEqual(["companyName", "expiresOn", "number", "status", "type"]);
    expect(JSON.stringify(view)).not.toMatch(/Karimov|secret|Secret|priceMinor/);
  });
});

describe("lookupPublicView", () => {
  it("validates the token shape before it touches the database", async () => {
    const world = createDocumentsWorld();
    for (const bad of ["", "abc", "../../etc/passwd", "00000000-0000-4000-8000-00000000000g", "00000000-0000-4000-8000-0000000000011"]) {
      expect(isQrToken(bad), bad).toBe(false);
      expect(await lookupPublicView(world.verifyDeps, bad)).toBeNull();
    }
    expect(world.state.publicLookups).toBe(0);
    expect(await lookupPublicView(world.verifyDeps, "00000000-0000-4000-8000-000000000999")).toBeNull();
    expect(world.state.publicLookups).toBe(1);
  });
});

describe("public verification route", () => {
  async function seeded() {
    const world = createDocumentsWorld();
    const a = await world.setup("A", "+998900000001");
    const orderId = world.addOrder(a.companyId, {
      type: "INTERNATIONAL", number: "2026-000042", cmrNumber: "CMR-4242", clientName: "Secret Client LLC", driverName: "Driver Secretov", plate: "99Z999ZZ",
    });
    const document = await world.uploadOk(a, {
      name: "karimov-passport-scan.pdf",
      bytes: PDF_BYTES("page"),
      fields: { type: "CMR", title: "Karimov Anvar pasporti 1234567", notes: "Narx 99 000 000 so'm, tel +998901112233", expiresAt: "2027-01-31", orderId, clientId: a.clientId, driverId: a.driverId, vehicleId: a.vehicleId },
    });
    return { world, a, document, orderId };
  }

  it("answers without a session and shows only type, number, validity and company name", async () => {
    const { world, document } = await seeded();
    const response = await world.call("GET", `/api/public/verify/${document.qrToken}`);
    expect(response.status).toBe(200);
    const body = await json<{ document: Record<string, unknown> }>(response);
    expect(Object.keys(body)).toEqual(["document"]);
    expect(body.document).toEqual({ type: "CMR", number: "CMR-4242", status: "VALID", expiresOn: "2027-01-31", companyName: "A" });
    expect(Object.keys(body.document).sort()).toEqual(["companyName", "expiresOn", "number", "status", "type"]);
  });

  it("leaks no price, name, plate, title, note, file name or id, in the body or the headers", async () => {
    const { world, a, document, orderId } = await seeded();
    const response = await world.call("GET", `/api/public/verify/${document.qrToken}`);
    const raw = await response.text();
    const everything = `${raw}\n${[...response.headers.entries()].map(([key, value]) => `${key}: ${value}`).join("\n")}`;
    const secrets = [
      "Karimov", "pasporti", "1234567", "Narx", "99 000 000", "+998901112233", "karimov-passport", "Secret Client", "Driver Secretov", "99Z999ZZ",
      "A Client", "A Driver", "01A111AA", "priceMinor", "price", "fileKey", "fileName", "mimeType", "sizeBytes", "uploadedBy", "notes", "title",
      document.id, orderId, a.companyId, a.clientId, a.driverId, a.vehicleId, a.ownerId,
    ];
    for (const secret of secrets) expect(everything, secret).not.toContain(secret);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
  });

  it("gives the same answer to a logged-in visitor: nothing is personalised", async () => {
    const { world, a, document } = await seeded();
    const anonymous = await (await world.call("GET", `/api/public/verify/${document.qrToken}`)).text();
    const signedIn = await (await world.call("GET", `/api/public/verify/${document.qrToken}`, { cookie: a.cookie })).text();
    expect(signedIn).toBe(anonymous);
  });

  it("answers 404 and nothing more for unknown, malformed and deleted documents", async () => {
    const { world, a, document } = await seeded();
    for (const token of ["00000000-0000-4000-8000-000000000999", "not-a-token", "..%2F..%2Fetc"]) {
      const response = await world.call("GET", `/api/public/verify/${token}`);
      expect(response.status, token).toBe(404);
      expect(await response.json()).toEqual({ error: { code: "NOT_FOUND" } });
    }
    expect((await world.call("DELETE", `/api/documents/${document.id}`, { cookie: a.cookie })).status).toBe(200);
    const gone = await world.call("GET", `/api/public/verify/${document.qrToken}`);
    expect(gone.status).toBe(404);
    expect(await errorCode(gone)).toBe("NOT_FOUND");
  });

  it("reports expiry and voided invoices", async () => {
    const { world, a } = await seeded();
    const expired = await world.uploadOk(a, { fields: { type: "INSURANCE", title: "Sug'urta", vehicleId: a.vehicleId, expiresAt: "2026-11-24" } });
    expect((await json<{ document: { status: string; number: unknown } }>(await world.call("GET", `/api/public/verify/${expired.qrToken}`))).document).toMatchObject({ status: "EXPIRED", number: null });

    const invoice = await world.uploadOk(a, { fields: { type: "INVOICE", title: "Hisob" } });
    world.attachInvoice(invoice.id, { number: "INV-2026-0001", status: "VOID" });
    expect((await json<{ document: { status: string; number: string } }>(await world.call("GET", `/api/public/verify/${invoice.qrToken}`))).document).toMatchObject({ status: "VOIDED", number: "INV-2026-0001" });
  });
});

describe("the database projection behind the public page", () => {
  it("selects only type, expiry, company name, order and invoice numbers", () => {
    const source = readFileSync(path.join(process.cwd(), "src/server/documents/prisma-repos.ts"), "utf8");
    const start = source.indexOf("async findPublicFacts");
    const end = source.indexOf("async orderForPdf");
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const block = source.slice(start, end);
    for (const forbidden of ["title", "notes", "fileName", "fileKey", "mimeType", "sizeBytes", "price", "fullName", "plate", "phone", "client", "driver", "vehicle", "uploadedBy", "include:"]) {
      expect(block, forbidden).not.toMatch(new RegExp(`\\b${forbidden}`));
    }
    expect(block).toContain("select:");
  });
});
